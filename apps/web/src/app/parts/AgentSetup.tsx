import { config } from '../../lib/config';
import { CopyButton } from './Qr';

const BUILD = `git clone ${config.repo}
cd leyden && pnpm install
pnpm --filter "@leyden/agent..." run build`;

/** The settings for an AI agent, once with the key hidden. The copy has it. */
export const agentSetup = (env: Record<string, string>) => JSON.stringify({ mcpServers: { leyden: { command: 'node', args: ['/path/to/leyden/packages/agent/dist/main.js'], env } } }, null, 2);

/** What has to be on the agent's computer first, and then its settings. */
export function AgentSteps({ setup, secret }: { setup: string; secret: string }) {
  return (
    <ol className="agent-steps">
      <li>
        <p>The server is not on npm yet. On the computer of the agent, once:</p>
        <pre className="cmd" tabIndex={0}>
          <code>{BUILD}</code>
        </pre>
        <CopyButton text={BUILD} label="Copy" className="btn btn--line btn--sm" />
      </li>
      <li>
        <p>Then put this into its settings, with the path to that folder:</p>
        <pre className="cmd given__setup" tabIndex={0}>
          <code>{setup.replace(secret, `${secret.slice(0, 5)}…`)}</code>
        </pre>
      </li>
    </ol>
  );
}
