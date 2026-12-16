import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { parseKgtm, serializeKgtm } from '../src/kgtm/format';
import { importXlsx } from '../src/xlsx/importXlsx';

// 골든 xlsx를 가져오기와 같은 경로로 .kgtm 텍스트로 만든다.
function kgtmOf(name: string): string {
  const b = readFileSync(`tests/fixtures/xlsx/${name}.xlsx`);
  return serializeKgtm(importXlsx(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).doc);
}

test('작업 폴더와 Unity 폴더를 고르고 내보내면 골든과 같은 JSON이 나온다', async ({ page }) => {
  // 폴더 선택창 대신 OPFS 폴더를 차례로(GameData, Assets) 돌려준다.
  await page.addInitScript(() => {
    const names = ['GameData', 'Assets'];
    let call = 0;
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker =
      async () => {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(names[call++], { create: true });
      };
  });
  await page.goto('/');

  await page.evaluate(
    async (files) => {
      const root = await navigator.storage.getDirectory();
      const put = async (dir: FileSystemDirectoryHandle, name: string, data: string) => {
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(data);
        await w.close();
      };
      const game = await root.getDirectoryHandle('GameData', { create: true });
      const data = await game.getDirectoryHandle('Data', { create: true });
      await put(
        game,
        'tablemanager.json',
        JSON.stringify({ tables: ['PL_CHARACTER', 'PL_STAGE'], unity: { copyDir: 'TableDataJ' } }),
      );
      await put(data, 'PL_CHARACTER.kgtm', files.character);
      await put(data, 'PL_STAGE.kgtm', files.stage);
      const assets = await root.getDirectoryHandle('Assets', { create: true });
      await assets.getDirectoryHandle('TableDataJ', { create: true });
    },
    { character: kgtmOf('PL_CHARACTER'), stage: kgtmOf('PL_STAGE') },
  );

  await page.getByRole('button', { name: '작업 폴더 고르기' }).click();
  // 머리띠의 [내보내기]가 내보내기 창을 띄운다. 창이 떠 있으면 뒤 화면은 가려져 창 안의 [내보내기]만 남는다.
  await page.getByRole('button', { name: '내보내기' }).click();
  const dialog = page.getByRole('dialog', { name: 'JSON 내보내기' });
  await dialog.getByRole('button', { name: 'Unity 에셋 폴더 고르기' }).click();
  await dialog.getByRole('button', { name: '내보내기' }).click();
  await expect(page.getByText('성공 2')).toBeVisible();

  const read = (path: string[]) =>
    page.evaluate(async (p) => {
      let dir = await navigator.storage.getDirectory();
      for (const seg of p.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
      return (await (await dir.getFileHandle(p[p.length - 1])).getFile()).text();
    }, path);

  const golden = readFileSync('tests/fixtures/expected/PL_CHARACTER.json', 'utf8');
  expect(await read(['GameData', 'Export', 'PL_CHARACTER.json'])).toBe(golden);
  expect(await read(['Assets', 'TableDataJ', 'PL_CHARACTER.json'])).toBe(golden);
  const stage = readFileSync('tests/fixtures/expected/PL_STAGE.json', 'utf8');
  expect(await read(['GameData', 'Export', 'PL_STAGE.json'])).toBe(stage);
  expect(await read(['Assets', 'TableDataJ', 'PL_STAGE.json'])).toBe(stage);
});

test('테이블을 열어 셀을 고치고 Ctrl+S로 저장하면 .kgtm에 쓰고 점이 사라진다', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker =
      async () => (await navigator.storage.getDirectory()).getDirectoryHandle('EditData', { create: true });
  });
  await page.goto('/');
  await page.evaluate(async (character) => {
    const root = await navigator.storage.getDirectory();
    const put = async (dir: FileSystemDirectoryHandle, name: string, data: string) => {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(data);
      await w.close();
    };
    const game = await root.getDirectoryHandle('EditData', { create: true });
    const data = await game.getDirectoryHandle('Data', { create: true });
    await put(game, 'tablemanager.json', JSON.stringify({ tables: ['PL_CHARACTER'] }));
    await put(data, 'PL_CHARACTER.kgtm', character);
  }, kgtmOf('PL_CHARACTER'));

  await page.getByRole('button', { name: '작업 폴더 고르기' }).click();
  const item = page.getByRole('button', { name: /^PL_CHARACTER/ });
  await item.click();
  await page.locator('td[data-addr="A2"]').click();
  await page.keyboard.type('메모');
  await page.keyboard.press('Enter');
  await expect(item.getByRole('img', { name: '저장 안 한 변경' })).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect(item.getByRole('img', { name: '저장 안 한 변경' })).toHaveCount(0);

  const text = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const data = await (await root.getDirectoryHandle('EditData')).getDirectoryHandle('Data');
    return (await (await data.getFileHandle('PL_CHARACTER.kgtm')).getFile()).text();
  });
  const doc = parseKgtm(text);
  expect(doc.sheets[0].rows[1][0]).toBe('메모');
  expect(serializeKgtm(doc)).toBe(text);
});
