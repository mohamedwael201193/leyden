//! A small Lightning node with a local HTTP door.
//!
//! The provider program talks to it on 127.0.0.1. It can pay an invoice once, tell what happened
//! to a payment, and show what it can still send. It never decides anything about dollars.

use std::{env, str::FromStr, sync::Arc, thread, time::Duration};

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
    config::{BackgroundSyncConfig, EsploraSyncConfig},
    entropy::NodeEntropy,
    lightning::{
        ln::{channelmanager::PaymentId, msgs::SocketAddress},
        routing::router::RouteParametersConfig,
    },
    lightning_invoice::{Bolt11Invoice, Bolt11InvoiceDescription, Description},
    payment::{PaymentKind, PaymentStatus},
    Builder, Node,
};
use serde::Deserialize;
use serde_json::{json, Value};

type App = Arc<Node>;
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
    let mut b = Builder::new();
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
            json!({ "status": "succeeded", "secret": secret, "fee_msat": p.fee_paid_msat })
        }
        PaymentStatus::Failed => json!({ "status": "failed" }),
        PaymentStatus::Pending => json!({ "status": "pending" }),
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
    let id: [u8; 32] = hex::decode(hash).map_err(bad)?.try_into().map_err(|_| bad("need 32 bytes"))?;
    on_node(node, move |n| look(n, &PaymentId(id)).map(Json)).await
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
        Arc::new(node)
    })
    .await
    .expect("start");
    println!("lightning node {} is running", node.node_id());

    let events = node.clone();
    thread::spawn(move || loop {
        let event = events.wait_next_event();
        println!("event {}", format!("{event:?}").split([' ', '{']).next().unwrap_or(""));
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
