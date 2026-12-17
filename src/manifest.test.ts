/// <reference types="node" />
// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(join(__dirname, '../public/manifest.webmanifest'), 'utf8'));

describe('manifest.webmanifest', () => {
  it('.kgtm을 열면 이미 열린 창을 쓴다(새 창을 띄우지 않는다)', () => {
    expect(manifest.file_handlers[0].accept['application/x-tablemanager']).toEqual(['.kgtm']);
    expect(manifest.launch_handler).toEqual({ client_mode: 'focus-existing' });
  });

  it('앱 id가 같은 사이트의 다른 앱(KGBone 등)과 겹치지 않는다', () => {
    // "./"는 사이트 주소(https://dudwo2199.github.io/) 기준으로 계산돼 다른 앱과 같은 id가 된다
    expect(manifest.id).toBe('/TableManager/');
  });
});
