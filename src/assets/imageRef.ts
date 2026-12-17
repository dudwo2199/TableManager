// 이미지 열의 셀 값과 이미지 폴더 설정을 해석한다.
import { isBadDir } from '../platform/project';

/** "파일.png#조각" 형태를 나눈다. 마지막 #부터가 조각 이름이고, 공백은 그대로 둔다. */
export function parseImageRef(value: string): { file: string; slice: string | null } {
  const i = value.lastIndexOf('#');
  if (i < 0) return { file: value, slice: null };
  return { file: value.slice(0, i), slice: value.slice(i + 1) };
}

/** 이미지 폴더 입력을 Assets 기준 상대 경로로 정리한다. 빈 값은 Assets 전체. */
export function normalizeImageDir(text: string): { dir: string } | { error: string } {
  let v = text.trim();
  if (/^assets$/i.test(v)) v = '';
  else if (/^assets\//i.test(v)) v = v.slice(7);
  v = v.replace(/\/+$/, '');
  if (v === '') return { dir: '' };
  if (isBadDir(v)) return { error: '이미지 폴더는 Assets 안의 상대 경로로 적어 주세요 (예: Icons/Items)' };
  return { dir: v };
}
