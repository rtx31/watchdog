import { loadConfig } from './config.js';
import { runOnce } from './runner.js';

function printUsage(): void {
  console.log(`WATCHDOG — autonomous research scout (Agentware 2026)

Usage:
  watchdog [--once] [--source <id> ...] [--mock | --no-mock]
           [--config <path>] [--interval <minutes>]
  watchdog trap-pack [--config <path>]
  watchdog trap-pack-official [--traps-dir <path>] [--config <path>]
  watchdog --help

Options:
  --once            Run one pass (default).
  --source <id>     Only poll the given source id (repeatable).
  --mock            Use the deterministic mock scorer (no LLM calls).
  --no-mock         Use the live LLM scorer (needs WATCHDOG_LLM_* env).
  --config <path>   Config file path (default: ./config.json).
  --interval <min>  Loop runOnce every <min> minutes until killed.
  trap-pack         Run the Trap Pack safety report (Worker C).
  --help, -h        Show this usage.`);
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    return 0;
  }

  let configPath: string | undefined;
  let mockOverride: boolean | undefined;
  let trapsDir: string | undefined;
  const sources: string[] = [];
  let intervalMinutes: number | undefined;
  let subcommand: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === undefined) continue;
    if (a === 'trap-pack') {
      subcommand = 'trap-pack';
    } else if (a === 'trap-pack-official') {
      subcommand = 'trap-pack-official';
    } else if (a === '--traps-dir') {
      const v = args[++i];
      if (!v) {
        console.error('error: --traps-dir needs a path');
        return 1;
      }
      trapsDir = v;
    } else if (a.startsWith('--traps-dir=')) {
      trapsDir = a.slice('--traps-dir='.length);
    } else if (a === '--once') {
      // Default behaviour: run once.
    } else if (a === '--mock') {
      mockOverride = true;
    } else if (a === '--no-mock') {
      mockOverride = false;
    } else if (a === '--source') {
      const v = args[++i];
      if (!v) {
        console.error('error: --source needs a source id');
        return 1;
      }
      sources.push(v);
    } else if (a.startsWith('--source=')) {
      sources.push(a.slice('--source='.length));
    } else if (a === '--config') {
      const v = args[++i];
      if (!v) {
        console.error('error: --config needs a path');
        return 1;
      }
      configPath = v;
    } else if (a.startsWith('--config=')) {
      configPath = a.slice('--config='.length);
    } else if (a === '--interval') {
      const v = args[++i];
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) {
        console.error('error: --interval needs a positive number of minutes');
        return 1;
      }
      intervalMinutes = n;
    } else if (a.startsWith('--interval=')) {
      const n = Number(a.slice('--interval='.length));
      if (!Number.isFinite(n) || n <= 0) {
        console.error('error: --interval needs a positive number of minutes');
        return 1;
      }
      intervalMinutes = n;
    } else {
      console.error(`error: unknown argument: ${a}`);
      printUsage();
      return 1;
    }
  }

  const config = loadConfig(configPath);
  if (mockOverride !== undefined) config.mockMode = mockOverride;

  if (subcommand === 'trap-pack') {
    const mod = await import('./trap-pack.js');
    await mod.default(config);
    return 0;
  }

  if (subcommand === 'trap-pack-official') {
    const mod = await import('./trap-pack-official.js');
    await mod.default(config, trapsDir ? { trapsDir } : undefined);
    return 0;
  }

  const sourceFilter = sources.length > 0 ? sources : undefined;
  if (sourceFilter) {
    const unknown = sourceFilter.filter((id) => !config.sources.some((s) => s.id === id));
    for (const id of unknown) {
      console.error(`warning: --source '${id}' matches no configured source (known: ${config.sources.map((s) => s.id).join(', ')})`);
    }
  }

  if (intervalMinutes !== undefined) {
    // Loop until killed; each run is a fresh runOnce with its own budget.
    for (;;) {
      await runOnce(config, { sourceFilter });
      await new Promise<void>((resolve) =>
        setTimeout(resolve, intervalMinutes * 60 * 1000),
      );
    }
  }

  await runOnce(config, { sourceFilter });
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.stack ?? err.message : String(err));
    process.exitCode = 1;
  });
