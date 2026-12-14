/** Trial installer seed and native pack-management menu. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { importPetPack, MAX_PACK_BYTES } from '../host/pack-import.ts';
import { writePrivateJson } from '../standalone/ai-storage.ts';
import { seedBundledResources } from './bundled-resources.ts';

const seeds = ['lulu-120fps-试用皮肤.zip', 'lumei-120fps-试用皮肤.zip'];

/**
 * Interpret the display update response, which returns the updated configuration on success.
 * @param httpOk - Whether the HTTP response succeeded.
 * @param body - Parsed response body.
 * @returns Whether the display update succeeded.
 */
export function displayUpdateSucceeded(httpOk: boolean, body: { ok?: boolean }): boolean {
  return httpOk && body.ok !== false;
}

/**
 * Install the trial's bundled characters once, without replacing existing preferences.
 * @param root - Directory containing the bundled seed packs.
 * @param home - Directory for standalone application data.
 * @returns A promise fulfilled after both packs and the seed marker are written.
 */
export async function seedTrial(root: string, home: string): Promise<void> {
  if (existsSync(join(root, 'full-release.json')) || existsSync(join(root, 'bundled-resources'))) {
    await seedBundledResources(root, home);
    return;
  }
  const directory = join(home, 'dsh-pet');
  const marker = join(directory, 'trial-seeded.json');
  if (existsSync(marker)) return;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const petDir = join(directory, 'pet');
  for (const filename of seeds) {
    const result = await importPetPack(await readFile(join(root, 'seed-packs', filename)), petDir);
    if (result.ids.length !== 1 || !result.ids[0]?.startsWith(filename.startsWith('lulu-') ? 'lulu-v5-preview120-import-' : 'lumei-v5-preview120-import-')) {
      throw new Error('试用角色包内容不匹配');
    }
    const id = result.ids[0];
    const file = join(petDir, `${id}-config.json`);
    const config = JSON.parse(readFileSync(file, 'utf8')) as { pets: Array<Record<string, unknown>> };
    if (!Array.isArray(config.pets) || config.pets.length !== 1) throw new Error('试用角色配置无效');
    if (!existsSync(join(petDir, `${id}-character.png`)) || !existsSync(join(petDir, `${id}-avatar.png`)) ||
        !existsSync(join(petDir, `${id}-animation`, '待机挥手样片.webm'))) throw new Error('试用角色素材不完整');
    config.pets[0]!.display = 'desktop';
    config.pets[0]!.workStatusEnabled = true;
    writePrivateJson(file, config);
  }
  const config = join(directory, 'main-config.jsonc');
  if (!existsSync(config) && !existsSync(join(directory, 'main-config.json'))) {
    writeFileSync(config, JSON.stringify({ pets: [] }), { flag: 'wx', mode: 0o600 });
  }
  writePrivateJson(marker, { version: 1 });
}

interface TrialElectron {
  app: { quit(): void; on(event: 'will-quit', listener: () => void): void };
  shell: { openPath(path: string): Promise<string> };
  dialog: {
    showOpenDialog(options: object): Promise<{ canceled: boolean; filePaths: string[] }>;
    showMessageBox(options: object): Promise<unknown>;
  };
  nativeImage: { createFromPath(path: string): { resize(options: object): object } };
  Tray: new (image: object) => { setToolTip(value: string): void; setContextMenu(menu: object): void; destroy(): void };
  Menu: { buildFromTemplate(template: object[]): object };
}

/**
 * Add a native management tray for importing resource packs into the trial.
 * @param root - Directory containing the bundled assets and packs.
 * @param home - Directory for standalone application data.
 * @param origin - Local service origin.
 * @param token - Token authorizing local service requests.
 */
export function installTrialMenu(root: string, home: string, origin: string, token: string): void {
  const { app, dialog, nativeImage, Tray, Menu, shell } = createRequire(import.meta.url)('electron') as TrialElectron;
  const tray = new Tray(nativeImage.createFromPath(join(root, 'assets', 'logo.png')).resize({ width: 18, height: 18 }));
  const title = existsSync(join(root, 'full-release.json')) ? '念启桌宠 · 完整动作版' : '噜噜和噜妹 · 试用版';
  tray.setToolTip(title);
  app.on('will-quit', () => tray.destroy());
  let busy = false;
  const importFile = async (path: string): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      if ((await stat(path)).size > MAX_PACK_BYTES) throw new Error('宠物包超过 64 MiB');
      const bytes = await readFile(path);
      if (bytes.length > MAX_PACK_BYTES) throw new Error('宠物包超过 64 MiB');
      const result = await importPetPack(bytes, join(home, 'dsh-pet', 'pet'));
      for (const id of result.ids) {
        const response = await fetch(`${origin}/dsh-pet-7340/pet-display`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'X-DSH-Pet-Token': token },
          body: JSON.stringify({ id, display: 'desktop' }),
        });
        const body = await response.json() as { ok?: boolean };
        if (!displayUpdateSucceeded(response.ok, body)) throw new Error('已导入，但无法启用桌面显示');
      }
      await dialog.showMessageBox({ type: 'info', title: '导入宠物包', message: '宠物包已导入，正在显示' });
    } catch (error) {
      await dialog.showMessageBox({ type: 'error', title: '导入失败', message: '无法导入宠物包', detail: error instanceof Error ? error.message : String(error) });
    } finally { busy = false; }
  };
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: title, enabled: false },
    { label: '导入宠物包 ZIP…', click: () => { void (async () => {
      try {
        const selected = await dialog.showOpenDialog({ title: '导入宠物包 ZIP', properties: ['openFile'], filters: [{ name: '宠物包 ZIP', extensions: ['zip'] }] });
        if (!selected.canceled && selected.filePaths[0]) await importFile(selected.filePaths[0]);
      } catch (error) {
        await dialog.showMessageBox({ type: 'error', title: '导入失败', message: '无法选择宠物包', detail: error instanceof Error ? error.message : String(error) });
      }
    })(); } },
    { label: '导入蓝毛小女仆', click: () => { void importFile(join(root, 'seed-packs', 'blue-maid-original.zip')); } },
    { label: '打开 Agent 接入文件夹', click: () => { void shell.openPath(join(home, 'dsh-pet')).then((error) => { if (error) return dialog.showMessageBox({ type: 'error', title: '打开失败', message: error }); }); } },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]));
}
