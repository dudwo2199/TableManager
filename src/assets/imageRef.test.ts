import { describe, expect, it } from 'vitest';
import { normalizeImageDir, parseImageRef } from './imageRef';

describe('parseImageRef', () => {
  it('파일 이름과 조각 이름을 나눈다', () => {
    expect(parseImageRef('icon.png')).toEqual({ file: 'icon.png', slice: null });
    expect(parseImageRef('icons.png#sword')).toEqual({ file: 'icons.png', slice: 'sword' });
    expect(parseImageRef('a#b.png#c')).toEqual({ file: 'a#b.png', slice: 'c' });
    expect(parseImageRef(' icon.png')).toEqual({ file: ' icon.png', slice: null });
  });
  it('마지막 .png#(대소문자 무시)에서 나눠 조각 이름의 #를 지킨다', () => {
    expect(parseImageRef('s.png#c#d')).toEqual({ file: 's.png', slice: 'c#d' });
    expect(parseImageRef('x.PNG#y')).toEqual({ file: 'x.PNG', slice: 'y' });
    expect(parseImageRef('a#b.png')).toEqual({ file: 'a#b.png', slice: null });
    expect(parseImageRef('a#b')).toEqual({ file: 'a#b', slice: null });
  });
});

describe('normalizeImageDir', () => {
  it('Assets 접두사와 끝 슬래시를 정리한다', () => {
    expect(normalizeImageDir('Assets/Icons/Items/')).toEqual({ dir: 'Icons/Items' });
    expect(normalizeImageDir('assets/Icons')).toEqual({ dir: 'Icons' });
    expect(normalizeImageDir(' Assets ')).toEqual({ dir: '' });
    expect(normalizeImageDir('')).toEqual({ dir: '' });
  });
  it('나쁜 값은 오류다', () => {
    for (const v of ['../x', 'C:/x', '/x', 'a\\b']) {
      expect(normalizeImageDir(v)).toEqual({ error: '이미지 폴더는 Assets 안의 상대 경로로 적어 주세요 (예: Icons/Items)' });
    }
  });
});
