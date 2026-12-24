//! A small Lightning node with a local HTTP door.
//!
//! The provider program talks to it on 127.0.0.1. It can pay an invoice once, tell what happened
//! to a payment, and show what it can still send. For receiving it makes an invoice for a hash that
//! somebody else chose, holds the incoming payment, and claims it only with that hash's secret.
//! It never decides anything about dollars.

use std::{
    collections::HashMap,
    env,
    str::FromStr,
    sync::{Arc, LazyLock, Mutex},
    thread,
    time::Duration,
};

use axum::{
    extract::{Path, Request, State},
    http::{header::AUTHORIZATION, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use ldk_node::{
    bitcoin::{secp256k1::PublicKey, Network},
    config::{BackgroundSyncConfig, Config, EsploraSyncConfig},
    entropy::NodeEntropy,
    lightning::{
        ln::{channelmanager::PaymentId, msgs::SocketAddress},
        routing::router::RouteParametersConfig,
        types::payment::{PaymentHash, PaymentPreimage},
    },
    lightning_invoice::{Bolt11Invoice, Bolt11InvoiceDescription, Description},
    payment::{PaymentDetails, PaymentDirection, PaymentKind, PaymentStatus},
    Builder, Event, Node,
};
use serde::Deserialize;
use serde_json::{json, Value};

type App = Arc<Node>;

/// What the node said when an incoming payment arrived: its amount, and the block after which it fails back.
#[derive(Clone, Copy)]
struct Held {
    amount_msat: u64,
    claim_deadline: Option<u32>,
}

/// Arrivals this process saw itself. A restart empties this list, and the node does not announce a payment
/// twice, so whether a payment is held is always read from the node's own database (see `look`). The provider
/// keeps the deadline in its database as soon as it sees it.
static HELD: LazyLock<Mutex<HashMap<[u8; 32], Held>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn held(hash: &[u8; 32]) -> Option<Held> {
    HELD.lock().ok().and_then(|m| m.get(hash).copied())
}

/// The node files an incoming payment under an id of its own, so this finds it by its hash.
static INBOUND: LazyLock<Mutex<HashMap<[u8; 32], PaymentId>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn inbound_id(hash: &[u8; 32]) -> Option<PaymentId> {
    INBOUND.lock().ok().and_then(|m| m.get(hash).copied())
}

/// Reads the incoming payments the node already knows, once at start.
fn index_inbound(n: &Node) {
    let mut token = None;
    while let Ok(page) = n.list_payments(token) {
        if let Ok(mut m) = INBOUND.lock() {
            for p in page.payments.iter().filter(|p| p.direction == PaymentDirection::Inbound) {
                if let PaymentKind::Bolt11 { hash, .. } = &p.kind {
                    m.insert(hash.0, p.id);
                }
            }
        }
        match page.next_page_token {
            Some(next) => token = Some(next),
            None => break,
        }
    }
}

fn bytes32(text: &str) -> Result<[u8; 32], Refusal> {
    hex::decode(text.trim()).map_err(bad)?.try_into().map_err(|_| bad("need 32 bytes in hex"))
}
type Answer = Result<Json<Value>, Refusal>;

struct Refusal(StatusCode, String);

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

fn bad(e: impl std::fmt::Display) -> Refusal {
    Refusal(StatusCode::BAD_REQUEST, e.to_string())
}

fn busy(e: impl std::fmt::Display) -> Refusal {
    Refusal(StatusCode::SERVICE_UNAVAILABLE, e.to_string())
}

fn var(name: &str) -> Option<String> {
    env::var(name).ok().filter(|v| !v.trim().is_empty())
}

/// Prints what the node reports. Warnings by default, more with LN_LOG=info or LN_LOG=debug.
struct Say;

impl log::Log for Say {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }
    fn log(&self, r: &log::Record) {
        println!("{} {}", r.level().as_str().to_lowercase(), r.args());
    }
    fn flush(&self) {}
}

/// Calls into the node block, so they run away from the web server's threads.
async fn on_node<T, F>(node: App, job: F) -> Result<T, Refusal>
where
    T: Send + 'static,
    F: FnOnce(&Node) -> Result<T, Refusal> + Send + 'static,
{
    tokio::task::spawn_blocking(move || job(&node)).await.map_err(busy)?
}

fn build() -> Node {
    let network = Network::from_str(&var("LN_NETWORK").unwrap_or("signet".into())).expect("LN_NETWORK");
    let seed: [u8; 64] = hex::decode(var("LN_SEED").expect("LN_SEED is missing").trim())
        .ok()
        .and_then(|b| b.try_into().ok())
        .expect("LN_SEED must be 64 bytes in hex");
    // Payments for a hash the provider chose are not in the node's own list until they arrive.
    // Only invoices this node signed can reach it, and the provider answers every one of them.
    let mut b = Builder::from_config(Config { manually_handle_unknown_bolt11_payments: true, ..Config::default() });
    b.set_network(network);
    b.set_storage_dir_path(var("LN_DIR").unwrap_or("data/lightning".into()));
    b.set_log_facade_logger();
    if let Some(url) = var("LN_ESPLORA") {
        let every = BackgroundSyncConfig {
            onchain_wallet_sync_interval_secs: 30,
            lightning_wallet_sync_interval_secs: 20,
            fee_rate_cache_update_interval_secs: 600,
        };
        let sync = EsploraSyncConfig { background_sync_config: Some(every), ..Default::default() };
        b.set_chain_source_esplora(url, Some(sync));
    } else {
        let host = var("LN_BITCOIND_HOST").expect("set LN_ESPLORA or LN_BITCOIND_HOST");
        let port = var("LN_BITCOIND_PORT").and_then(|p| p.parse().ok()).unwrap_or(18443);
        b.set_chain_source_bitcoind_rpc(
            host,
            port,
            var("LN_BITCOIND_USER").unwrap_or("leyden".into()),
            var("LN_BITCOIND_PASS").unwrap_or("leyden".into()),
            None,
        );
    }
    match var("LN_RGS") {
        Some(url) => b.set_gossip_source_rgs(url),
        None => b.set_gossip_source_p2p(),
    };
    if let Some(listen) = var("LN_LISTEN") {
        b.set_node_alias("leyden".into()).expect("alias");
        b.set_listening_addresses(vec![SocketAddress::from_str(&listen).expect("LN_LISTEN")]).expect("listen");
    }
    match var("LN_DATABASE_URL") {
        // Another copy may still hold the lease while the host swaps versions, so wait for it.
        Some(url) => loop {
            match b.build_with_postgres_store(
                NodeEntropy::from_seed_bytes(seed),
                url.clone(),
                None,
                Some("leyden_lightning".into()),
                var("LN_DATABASE_CA"),
            ) {
                Ok(node) => break node,
                Err(e) if format!("{e:?}").contains("KVStoreAlreadyInUse") => {
                    println!("waiting for the previous copy to let go of the database");
                    thread::sleep(Duration::from_secs(5));
                }
                Err(e) => panic!("could not open the node: {e:?}"),
            }
        },
        None => b.build(NodeEntropy::from_seed_bytes(seed)).expect("could not open the node"),
    }
}

async fn info(State(node): State<App>) -> Answer {
    on_node(node, |n| {
        let (status, balance) = (n.status(), n.list_balances());
        let channels: Vec<Value> = n
            .list_channels()
            .iter()
            .map(|c| {
                json!({
                    "peer": c.counterparty.node_id.to_string(),
                    "ready": c.is_channel_ready,
                    "usable": c.is_usable,
                    "capacity_sats": c.channel_value_sats,
                    "can_send_msat": c.outbound_capacity_msat,
                    "can_receive_msat": c.inbound_capacity_msat,
                    "confirmations": c.confirmations,
                    "funding": c.funding_txo.map(|o| o.txid.to_string()),
                })
            })
            .collect();
        let can_send: u64 =
            n.list_channels().iter().filter(|c| c.is_usable).map(|c| c.outbound_capacity_msat).sum();
        Ok(Json(json!({
            "node_id": n.node_id().to_string(),
            "running": status.is_running,
            "height": status.current_best_block.height,
            "synced_at": status.latest_lightning_wallet_sync_timestamp,
            "graph_at": status.latest_rgs_snapshot_timestamp,
            "onchain_sats": balance.total_onchain_balance_sats,
            "onchain_spendable_sats": balance.spendable_onchain_balance_sats,
            "can_send_msat": can_send,
            "channels": channels,
        })))
    })
    .await
}

async fn address(State(node): State<App>) -> Answer {
    on_node(node, |n| {
        let a = n.onchain_payment().new_address().map_err(busy)?;
        Ok(Json(json!({ "address": a.to_string() })))
    })
    .await
}

#[derive(Deserialize)]
struct Peer {
    node_id: String,
    address: String,
    #[serde(default)]
    sats: u64,
}

impl Peer {
    fn parse(&self) -> Result<(PublicKey, SocketAddress), Refusal> {
        let address = SocketAddress::from_str(&self.address).map_err(|e| bad(format!("{e:?}")))?;
        Ok((PublicKey::from_str(&self.node_id).map_err(bad)?, address))
    }
}

async fn connect(State(node): State<App>, Json(p): Json<Peer>) -> Answer {
    let (id, at) = p.parse()?;
    on_node(node, move |n| {
        n.connect(id, at, true).map_err(busy)?;
        Ok(Json(json!({ "connected": true })))
    })
    .await
}

async fn channel(State(node): State<App>, Json(p): Json<Peer>) -> Answer {
    let (id, at) = p.parse()?;
    on_node(node, move |n| {
        let c = n.open_channel(id, at, p.sats, None, None, None).map_err(busy)?;
        Ok(Json(json!({ "channel": c.0.to_string() })))
    })
    .await
}

#[derive(Deserialize)]
struct NewInvoice {
    msat: u64,
    note: String,
    expiry: u32,
}

async fn invoice(State(node): State<App>, Json(i): Json<NewInvoice>) -> Answer {
    on_node(node, move |n| {
        let note = Bolt11InvoiceDescription::Direct(Description::new(i.note).map_err(bad)?);
        let made = n.bolt11_payment().receive(i.msat, &note, i.expiry).map_err(busy)?;
        Ok(Json(json!({ "invoice": made.to_string() })))
    })
    .await
}

/// The hash of an incoming payment that waits for a secret we do not have. The node files such a payment only
/// when it arrives, so a pending one is a held one. An invoice of our own already has its secret on file.
fn waiting_for_secret(p: &PaymentDetails) -> Option<[u8; 32]> {
    match &p.kind {
        PaymentKind::Bolt11 { hash, preimage: None, .. } if p.direction == PaymentDirection::Inbound => Some(hash.0),
        _ => None,
    }
}

/// A payment by its hash: one we send under the hash itself, or an incoming one under the node's id.
fn look_hash(n: &Node, hash: &[u8; 32]) -> Result<Value, Refusal> {
    let sent = look(n, &PaymentId(*hash))?;
    match inbound_id(hash) {
        Some(id) if sent["status"] == "none" => look(n, &id),
        _ => Ok(sent),
    }
}

fn look(n: &Node, id: &PaymentId) -> Result<Value, Refusal> {
    let Some(p) = n.payment(id).map_err(busy)? else {
        return Ok(json!({ "status": "none" }));
    };
    let secret = match &p.kind {
        PaymentKind::Bolt11 { preimage, .. } => preimage.map(|s| hex::encode(s.0)),
        _ => None,
    };
    Ok(match p.status {
        PaymentStatus::Succeeded => {
            json!({ "status": "succeeded", "secret": secret, "fee_msat": p.fee_paid_msat, "amount_msat": p.amount_msat })
        }
        PaymentStatus::Failed => json!({ "status": "failed" }),
        PaymentStatus::Pending => match waiting_for_secret(&p) {
            Some(hash) => {
                let seen = held(&hash);
                json!({
                    "status": "held",
                    "amount_msat": seen.map(|h| h.amount_msat).or(p.amount_msat),
                    "claim_deadline": seen.and_then(|h| h.claim_deadline),
                    "height": n.status().current_best_block.height,
                })
            }
            None => json!({ "status": "pending" }),
        },
    })
}

#[derive(Deserialize)]
struct Pay {
    invoice: String,
    max_fee_msat: u64,
    /// The payment can be stuck for at most this many Bitcoin blocks.
    max_blocks: u32,
}

/// Pays an invoice. Asking twice never pays twice, because the payment id is the invoice's hash.
async fn pay(State(node): State<App>, Json(p): Json<Pay>) -> Answer {
    let invoice = Bolt11Invoice::from_str(p.invoice.trim()).map_err(|e| bad(format!("{e:?}")))?;
    on_node(node, move |n| {
        let id = PaymentId(invoice.payment_hash().0);
        let seen = look(n, &id)?;
        if seen["status"] == "none" {
            let limits = RouteParametersConfig {
                max_total_routing_fee_msat: Some(p.max_fee_msat),
                max_total_cltv_expiry_delta: p.max_blocks,
                ..Default::default()
            };
            n.bolt11_payment().send(&invoice, Some(limits)).map_err(busy)?;
            return Ok(Json(json!({ "status": "pending" })));
        }
        Ok(Json(seen))
    })
    .await
}

async fn payment(State(node): State<App>, Path(hash): Path<String>) -> Answer {
    let id = bytes32(&hash)?;
    on_node(node, move |n| look_hash(n, &id).map(Json)).await
}

#[derive(Deserialize)]
struct NewHold {
    hash: String,
    msat: u64,
    note: String,
    expiry: u32,
    /// Blocks that the last hop must leave us to claim. More blocks give the receiver more time.
    final_blocks: u16,
}

/// An invoice for a hash whose secret only the receiver knows. A payment to it waits until we claim it.
async fn hold(State(node): State<App>, Json(h): Json<NewHold>) -> Answer {
    let hash = bytes32(&h.hash)?;
    on_node(node, move |n| {
        if look_hash(n, &hash)?["status"] != "none" {
            return Err(bad("this hash was already used"));
        }
        let note = Bolt11InvoiceDescription::Direct(Description::new(h.note).map_err(bad)?);
        let made = n
            .bolt11_payment()
            .receive_for_hash_with_min_final_cltv_expiry_delta(h.msat, &note, h.expiry, PaymentHash(hash), h.final_blocks)
            .map_err(busy)?;
        Ok(Json(json!({ "invoice": made.to_string() })))
    })
    .await
}

#[derive(Deserialize)]
struct Claim {
    secret: String,
}

/// Takes a held payment with its secret. Asking twice is harmless.
async fn claim(State(node): State<App>, Json(c): Json<Claim>) -> Answer {
    let secret = bytes32(&c.secret)?;
    on_node(node, move |n| {
        let hash = PaymentHash::from(PaymentPreimage(secret)).0;
        let seen = look_hash(n, &hash)?;
        if let (Some(id), Some("held")) = (inbound_id(&hash), seen["status"].as_str()) {
            n.bolt11_payment().claim_for_id(id, PaymentPreimage(secret)).map_err(busy)?;
            return Ok(Json(json!({ "status": "claiming" })));
        }
        Ok(Json(seen))
    })
    .await
}

/// Sends a held payment back to its payer.
async fn fail(State(node): State<App>, Path(hash): Path<String>) -> Answer {
    let hash = bytes32(&hash)?;
    on_node(node, move |n| {
        if let (Some(id), Some("held")) = (inbound_id(&hash), look_hash(n, &hash)?["status"].as_str()) {
            n.bolt11_payment().fail_for_id(id).map_err(busy)?;
            if let Ok(mut m) = HELD.lock() {
                m.remove(&hash);
            }
        }
        look_hash(n, &hash).map(Json)
    })
    .await
}

async fn guard(State(token): State<Arc<String>>, req: Request, next: Next) -> Response {
    let given = req.headers().get(AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or("");
    if given != token.as_str() {
        return Refusal(StatusCode::UNAUTHORIZED, "not allowed".into()).into_response();
    }
    next.run(req).await
}

#[tokio::main]
async fn main() {
    let level = var("LN_LOG").and_then(|l| l.parse().ok()).unwrap_or(log::LevelFilter::Warn);
    let _ = log::set_logger(&Say).map(|()| log::set_max_level(level));
    let token = Arc::new(format!("Bearer {}", var("LN_TOKEN").expect("LN_TOKEN is missing")));
    let node = tokio::task::spawn_blocking(|| {
        let node = build();
        node.start().expect("could not start the node");
        index_inbound(&node);
        Arc::new(node)
    })
    .await
    .expect("start");
    println!("lightning node {} is running", node.node_id());

    let events = node.clone();
    thread::spawn(move || loop {
        let event = events.wait_next_event();
        println!("event {}", format!("{event:?}").split([' ', '{']).next().unwrap_or(""));
        if let Ok(mut m) = HELD.lock() {
            match &event {
                Event::PaymentClaimable { payment_id, payment_hash, claimable_amount_msat, claim_deadline, .. } => {
                    m.insert(payment_hash.0, Held { amount_msat: *claimable_amount_msat, claim_deadline: *claim_deadline });
                    if let Ok(mut ids) = INBOUND.lock() {
                        ids.insert(payment_hash.0, *payment_id);
                    }
                }
                Event::PaymentReceived { payment_hash, .. } => {
                    m.remove(&payment_hash.0);
                }
                Event::PaymentFailed { payment_hash: Some(h), .. } => {
                    m.remove(&h.0);
                }
                _ => {}
            }
        }
        if events.event_handled().is_err() {
            thread::sleep(Duration::from_secs(1));
        }
    });

    let app = Router::new()
        .route("/info", get(info))
        .route("/address", post(address))
        .route("/connect", post(connect))
        .route("/channel", post(channel))
        .route("/invoice", post(invoice))
        .route("/pay", post(pay))
        .route("/payment/{hash}", get(payment))
        .route("/hold", post(hold))
        .route("/claim", post(claim))
        .route("/fail/{hash}", post(fail))
        .layer(middleware::from_fn_with_state(token, guard))
        .with_state(node.clone());
    let at = var("LN_HTTP").unwrap_or("127.0.0.1:9740".into());
    let door = tokio::net::TcpListener::bind(&at).await.expect("LN_HTTP");
    println!("listening on {at}");
    axum::serve(door, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("server");
    let _ = tokio::task::spawn_blocking(move || node.stop()).await;
}
