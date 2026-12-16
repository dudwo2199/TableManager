// @vitest-environment node
import { describe, expect, it } from 'vitest';
// @ts-expect-error 순수 JS 모듈(타입 선언 없음)
import { fillServiceWorker } from './vite-precache.mjs';

const SOURCE = "const VERSION = 'dev';\nconst FILES = [];\n";
const bytes = (s: string) => Buffer.from(s);

function filesOf(out: string): string[] {
  return JSON.parse(/^const FILES = (.*);$/m.exec(out)![1]);
}
function versionOf(out: string): string {
  return JSON.parse(/^const VERSION = (.*);$/m.exec(out)![1]);
}

describe('fillServiceWorker', () => {
  it('sw.js는 목록에서 빼고 index.html은 ./로 담는다', () => {
    const out = fillServiceWorker(SOURCE, [
      ['sw.js', bytes('x')],
      ['index.html', bytes('<html>')],
      ['assets/index-abc.js', bytes('js')],
    ]);
    const files = filesOf(out);
    expect(files).not.toContain('sw.js');
    expect(files).toContain('./');
    expect(files).not.toContain('index.html');
    expect(files).toContain('assets/index-abc.js');
  });

  it('내용이 바뀌면 VERSION이 바뀌고, 같으면 같다', () => {
    const a = fillServiceWorker(SOURCE, [['index.html', bytes('1')]]);
    const b = fillServiceWorker(SOURCE, [['index.html', bytes('2')]]);
    const c = fillServiceWorker(SOURCE, [['index.html', bytes('1')]]);
    expect(versionOf(a)).not.toBe(versionOf(b));
    expect(versionOf(a)).toBe(versionOf(c));
    expect(versionOf(a)).not.toBe('dev');
  });

  it('VERSION/FILES 줄이 없으면 오류', () => {
    expect(() => fillServiceWorker('nothing', [])).toThrow();
  });
});
