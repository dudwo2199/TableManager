import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const fixture = (path: string) => readFileSync(`tests/fixtures/${path}`);

test('엑셀 폴더를 가져와 셀 하나를 고치고 저장·내보내기하면 .kgtm은 한 줄만 바뀌고 되돌리면 골든과 같다', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker =
      async () => (await navigator.storage.getDirectory()).getDirectoryHandle('LegacyData', { create: true });
  });
  await page.goto('/');

  // 1단계 모양의 폴더: 목록 파일, 설정 파일, Data/*.xlsx
  await page.evaluate(
    async (files) => {
      const root = await navigator.storage.getDirectory();
      const put = async (dir: FileSystemDirectoryHandle, name: string, data: string | Uint8Array) => {
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(data as FileSystemWriteChunkType);
        await w.close();
      };
      const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const game = await root.getDirectoryHandle('LegacyData', { create: true });
      const data = await game.getDirectoryHandle('Data', { create: true });
      await put(game, 'TF_EXPORTER.xlsx', bytes(files.list));
      await put(game, 'exporter_settings.json', JSON.stringify({ copyDir: '../Assets/TableDataJ' }));
      await put(data, 'PL_CHARACTER.xlsx', bytes(files.character));
      await put(data, 'PL_STAGE.xlsx', bytes(files.stage));
    },
    {
      list: fixture('xlsx/TF_EXPORTER.xlsx').toString('base64'),
      character: fixture('xlsx/PL_CHARACTER.xlsx').toString('base64'),
      stage: fixture('xlsx/PL_STAGE.xlsx').toString('base64'),
    },
  );

  const read = (path: string[]) =>
    page.evaluate(async (p) => {
      let dir = await navigator.storage.getDirectory();
      for (const seg of p.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
      return (await (await dir.getFileHandle(p[p.length - 1])).getFile()).text();
    }, path);
  const kgtmPath = ['LegacyData', 'Data', 'PL_CHARACTER.kgtm'];
  const exportedPath = ['LegacyData', 'Export', 'PL_CHARACTER.json'];

  // 가져오기
  await page.getByRole('button', { name: '작업 폴더 고르기' }).click();
  const importDialog = page.getByRole('region', { name: '엑셀에서 가져오기' });
  await importDialog.getByRole('button', { name: '모두 가져오기' }).click();
  await expect(importDialog.getByText('성공 2')).toBeVisible();
  await expect(importDialog.getByText('계산 결과가 엑셀과 모두 같아요.')).toHaveCount(2);
  await importDialog.getByRole('button', { name: '확인' }).click();

  const original = await read(kgtmPath);

  // 데이터 셀(G5, abilityValue) 하나를 고치고 저장
  await page.getByRole('button', { name: /^PL_CHARACTER/ }).click();
  const cell = page.locator('td[data-addr="G5"]');
  const edit = async (value: string) => {
    await cell.click();
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+s');
    await expect(page.getByRole('img', { name: '저장 안 한 변경' })).toHaveCount(0);
  };
  await edit('7');

  const edited = await read(kgtmPath);
  const before = original.split('\n');
  const after = edited.split('\n');
  expect(after).toHaveLength(before.length);
  const changed = before.flatMap((line, i) => (line === after[i] ? [] : [i]));
  expect(changed).toHaveLength(1);
  expect(before[changed[0]]).toContain('"=\\"HERO_\\"&A5"');
  expect(after[changed[0]]).toBe(before[changed[0]].replace('FALSE)", 0, 0, 1, "기본 주인공"', 'FALSE)", 7, 0, 1, "기본 주인공"'));

  // 내보내기: 고친 값이 JSON에 들어간다.
  const exportAll = async () => {
    await page.getByRole('button', { name: '내보내기' }).click();
    const dialog = page.getByRole('dialog', { name: 'JSON 내보내기' });
    await dialog.getByRole('button', { name: '내보내기' }).click();
    await expect(page.getByText('성공 2')).toBeVisible();
    await dialog.getByRole('button', { name: '닫기' }).click();
  };
  await exportAll();
  const golden = readFileSync('tests/fixtures/expected/PL_CHARACTER.json', 'utf8');
  const exported = await read(exportedPath);
  expect(exported).not.toBe(golden);
  expect(JSON.parse(exported).PL_CHARACTER[0].abilityValue).toBe(7);

  // 되돌려 저장하고 다시 내보내면 골든과 바이트까지 같다.
  await edit('0');
  expect(await read(kgtmPath)).toBe(original);
  await exportAll();
  expect(await read(exportedPath)).toBe(golden);
});
