import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const unity = (name: string) => readFileSync(`tests/fixtures/unity/${name}`);

const sheet = {
  name: 'ITEM',
  columns: [{}, { type: 'image', imageDir: 'Icons' }],
  frozen: { rows: 4, cols: 0 },
  rows: [
    [1, 1],
    ['', ''],
    ['번호', '아이콘'],
    ['id', 'icon'],
    [1, 'icon_a.png'],
    [2, 'ColorIcons.png#ColorIcons_4'],
    [3, 'nope.png'],
  ],
};

test('이미지 열: 에셋 폴더를 고르면 썸네일이 보이고, 더블클릭으로 조각을 고르고, 내보낼 때 없는 이미지를 경고한다', async ({ page }) => {
  // showDirectoryPicker: 첫 호출은 작업 폴더(Work), 그다음은 Unity 에셋 폴더(Assets).
  await page.addInitScript(() => {
    let calls = 0;
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker =
      async () => (await navigator.storage.getDirectory()).getDirectoryHandle(calls++ === 0 ? 'Work' : 'Assets', { create: true });
  });
  await page.goto('/');

  await page.evaluate(
    async (files) => {
      const root = await navigator.storage.getDirectory();
      const put = async (dir: FileSystemDirectoryHandle, name: string, data: string | Uint8Array) => {
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(data as FileSystemWriteChunkType);
        await w.close();
      };
      const sub = (d: FileSystemDirectoryHandle, n: string) => d.getDirectoryHandle(n, { create: true });
      const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const work = await sub(root, 'Work');
      await put(
        work,
        'tablemanager.json',
        JSON.stringify({ version: 1, dataDir: 'Data', exportDir: 'Export', tables: ['ITEM'], unity: { copyDir: 'Out', mapDir: 'Out' } }),
      );
      await put(await sub(work, 'Data'), 'ITEM.kgtm', files.kgtm);
      const assets = await sub(root, 'Assets');
      const icons = await sub(assets, 'Icons');
      await put(icons, 'icon_a.png', bytes(files.iconA));
      const sheetDir = await sub(icons, 'Sheet');
      await put(sheetDir, 'ColorIcons.png', bytes(files.color));
      await put(sheetDir, 'ColorIcons.png.meta', files.meta);
      await put(await sub(assets, 'Other'), 'icon_a.png', bytes(files.iconA));
    },
    {
      kgtm: JSON.stringify({ format: 'tablemanager-table', version: 1, sheets: [sheet] }),
      iconA: unity('icon_a.png').toString('base64'),
      color: unity('ColorIcons.png').toString('base64'),
      meta: unity('ColorIcons.png.meta').toString('utf8'),
    },
  );

  const read = (path: string[]) =>
    page.evaluate(async (p) => {
      let dir = await navigator.storage.getDirectory();
      for (const seg of p.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
      return (await (await dir.getFileHandle(p[p.length - 1])).getFile()).text();
    }, path);

  // 1. 작업 폴더를 고르고 ITEM을 연다. 에셋 폴더가 없어 확인하지 않는다.
  await page.getByRole('button', { name: '작업 폴더 고르기' }).click();
  await page.getByRole('button', { name: /^ITEM/ }).click();
  await expect(page.locator('td[data-addr="B5"] [data-image="off"]')).toBeVisible();

  // 열 머리를 오른쪽 클릭하면 메뉴가 열리고, 이미지 열 셀도 메뉴가 열린다.
  await page.locator('th[data-col="2"]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '열 설정…' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('td[data-addr="B5"]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '이미지 고르기…' })).toBeVisible();
  await page.keyboard.press('Escape');

  // 2. 내보내기 창에서 에셋 폴더를 고르면 B5는 썸네일이 보이고 B7은 없다고 나온다.
  await page.getByRole('button', { name: '내보내기' }).click();
  const dialog = page.getByRole('dialog', { name: 'JSON 내보내기' });
  await dialog.getByRole('button', { name: 'Unity 에셋 폴더 고르기' }).click();
  await expect(dialog.getByRole('button', { name: 'Unity 에셋 폴더 바꾸기' })).toBeVisible();
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('td[data-addr="B5"] [data-image="ok"] img')).toBeVisible();
  await expect(page.locator('td[data-addr="B6"] [data-image="ok"] img')).toBeVisible();
  await expect(page.locator('td[data-addr="B7"] [data-image="missing"]')).toBeVisible();

  // 3. B7을 더블클릭해 조각을 펼치고 ColorIcons_0을 고른다.
  await page.locator('td[data-addr="B7"]').dblclick();
  const picker = page.getByRole('dialog', { name: '이미지 고르기' });
  await picker.getByRole('button', { name: '조각 8개' }).click();
  await picker.getByRole('option', { name: 'ColorIcons_0' }).dblclick();
  await expect(picker).toHaveCount(0);
  const b7 = page.locator('td[data-addr="B7"]');
  await expect(b7).toContainText('ColorIcons.png#ColorIcons_0');
  await expect(b7.locator('[data-image="ok"] img')).toBeVisible();

  // 4. 내보내면 경고가 없다.
  const exportRun = async () => {
    await page.getByRole('button', { name: '내보내기' }).click();
    await dialog.getByRole('button', { name: '내보내기' }).click();
    await expect(dialog.getByText('성공 1')).toBeVisible();
  };
  await exportRun();
  await expect(dialog).not.toContainText('이미지');
  await dialog.getByRole('button', { name: '닫기' }).click();

  // B7을 nope.png로 되돌리고(직접 입력) 다시 내보내면 경고가 나온다. 내보내기는 막히지 않는다.
  await b7.click();
  await page.keyboard.type('nope.png');
  await page.keyboard.press('Enter');
  await expect(page.locator('td[data-addr="B7"] [data-image="missing"]')).toBeVisible();
  await exportRun();
  await expect(dialog).toContainText('ITEM!B7: 이미지 없음 (nope.png)');
  await dialog.getByRole('button', { name: '닫기' }).click();

  // 5. 내보낸 JSON에는 이미지 열 값이 문자열 그대로 들어 있다.
  const json = JSON.parse(await read(['Work', 'Export', 'ITEM.json']));
  expect(json.ITEM.map((r: { icon: string }) => r.icon)).toEqual(['icon_a.png', 'ColorIcons.png#ColorIcons_4', 'nope.png']);
});
