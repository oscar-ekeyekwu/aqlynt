import { homedir } from 'node:os';
import type { ActorDTO, SettingsDTO, ToastDTO } from '../../shared/models';
import { runCommand } from '../exec/runner';
import type { LedgerService } from '../ledger/ledger';
import type { Guard } from '../permissions/guard';
import type { ToolchainRegistry } from '../toolchain/registry';
import { AqlyntError, ErrorCodes } from '../util/errors';
import type { Logger } from '../util/logger';

/** Pseudo-project used for machine-wide (not project-scoped) audit records and approvals. */
export const GLOBAL_PROJECT_ID = '_global';

/**
 * Runtime & integration manager: installs optional third-party tooling only with explicit,
 * per-install approval that shows the exact command and licence. Nothing is bundled or downloaded
 * silently; the toolchain registry re-detects the tool afterwards to verify the install.
 */
export class IntegrationManager {
  constructor(
    private readonly toolchain: ToolchainRegistry,
    private readonly guard: Guard,
    private readonly ledger: LedgerService,
    private readonly settings: () => Promise<SettingsDTO>,
    private readonly logger: Logger,
    private readonly notify: (t: ToastDTO) => void = () => undefined,
  ) {}

  async install(id: string): Promise<{ started: boolean; message: string }> {
    const def = this.toolchain.definition(id);
    if (!def) throw new AqlyntError(ErrorCodes.NotFound, `Unknown integration: ${id}`);
    const recipe = def.install;
    if (!recipe?.command) {
      return { started: false, message: recipe?.instructions ?? `No automated installer is available for ${def.name}. Install it manually and press Refresh.` };
    }
    const actor: ActorDTO = { kind: 'user' };
    const commandLine = `${recipe.command.command} ${recipe.command.args.join(' ')}`;
    await this.guard.authorize({
      projectId: GLOBAL_PROJECT_ID,
      capability: 'integration.install',
      actor,
      title: `Install ${def.name}`,
      detail: `Command: ${commandLine}\nWorking directory: ${homedir()}\nLicence: ${recipe.license ?? 'see project homepage'}\nHomepage: ${recipe.homepage ?? 'n/a'}\n\nThis downloads third-party software from its official distribution channel and installs it for your user account.`,
    });
    const settings = await this.settings();
    void (async () => {
      const result = await runCommand({
        command: recipe.command!.command,
        args: recipe.command!.args,
        cwd: homedir(),
        envMode: 'inherit',
        timeoutMs: 15 * 60_000,
        maxOutputBytes: settings.execution.maxOutputKb * 1024,
      });
      await this.toolchain.refresh([id]);
      const ok = result.exitCode === 0 && this.toolchain.isAvailable(id);
      await this.ledger.append(GLOBAL_PROJECT_ID, {
        type: 'integration.installed',
        actor,
        summary: `${ok ? 'Installed' : 'Install failed'}: ${def.name}`,
        data: { integration: id, command: commandLine, exitCode: result.exitCode, verified: ok, output: result.output.slice(-4000) },
      });
      if (!ok) this.logger.warn('Integration install failed', { id, exitCode: result.exitCode });
      this.notify(ok ? { level: 'success', message: `${def.name} installed and verified.` } : { level: 'error', message: `Installing ${def.name} failed (exit ${result.exitCode ?? 'n/a'}). See the ledger for output.` });
    })();
    return { started: true, message: `Installing ${def.name}… Aqlynt will re-detect it when the installer finishes.` };
  }
}
