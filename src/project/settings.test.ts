import { describe, expect, it } from 'vitest';
import {
  SettingsError,
  copyDirError,
  parseSettings,
  serializeSettings,
  settingsFromLegacy,
  type ProjectSettings,
} from './settings';

const SPEC_EXAMPLE = `{
  "version": 1,
  "dataDir": "Data",
  "exportDir": "Export",
  "tables": [
    "PL_CHARACTER",
    "PL_STAGE",
    "TILE_SET"
  ],
  "unity": {
    "copyDir": "0_Common/1_LocalBundles/TableDataJ",
    "mapDir": "0_Common/1_LocalBundles/TableDataJ"
  }
}
`;

describe('parseSettings / serializeSettings', () => {
  it('기획서 예시를 왕복해도 같다', () => {
    const s = parseSettings(SPEC_EXAMPLE);
    expect(s.tables).toEqual(['PL_CHARACTER', 'PL_STAGE', 'TILE_SET']);
    expect(s.unity.copyDir).toBe('0_Common/1_LocalBundles/TableDataJ');
    expect(serializeSettings(s)).toBe(SPEC_EXAMPLE);
  });

  it('빈 객체는 기본값이 된다', () => {
    expect(parseSettings('{}')).toEqual({
      version: 1,
      dataDir: 'Data',
      exportDir: 'Export',
      tables: [],
      unity: { copyDir: '', mapDir: '' },
    });
  });

  it('mapDir이 없으면 copyDir과 같게 한다', () => {
    const s = parseSettings('{"unity":{"copyDir":"A/B"}}');
    expect(s.unity.mapDir).toBe('A/B');
  });

  it('tables가 문자열 배열이 아니면 SettingsError', () => {
    expect(() => parseSettings('{"tables":"X"}')).toThrow(SettingsError);
    expect(() => parseSettings('{"tables":[1]}')).toThrow(SettingsError);
    expect(() => parseSettings('{"tables":[1]}')).toThrow('tablemanager.json 형식이 맞지 않아요');
  });

  it('JSON이 아니거나 객체가 아니면 SettingsError', () => {
    expect(() => parseSettings('not json')).toThrow(SettingsError);
    expect(() => parseSettings('[]')).toThrow(SettingsError);
    expect(() => parseSettings('{"dataDir":3}')).toThrow(SettingsError);
    expect(() => parseSettings('{"unity":"x"}')).toThrow(SettingsError);
  });

  it('serialize 결과는 끝 줄바꿈이 있고 다시 읽으면 같다', () => {
    const s: ProjectSettings = {
      version: 1,
      dataDir: 'Data',
      exportDir: 'Export',
      tables: [],
      unity: { copyDir: '', mapDir: '' },
    };
    const text = serializeSettings(s);
    expect(text.endsWith('\n')).toBe(true);
    expect(parseSettings(text)).toEqual(s);
  });
});

describe('settingsFromLegacy', () => {
  it('copyDir와 mapDir를 같게 만든다', () => {
    const s = settingsFromLegacy(['PL_CHARACTER'], '0_Common/TableDataJ');
    expect(s.tables).toEqual(['PL_CHARACTER']);
    expect(s.unity.copyDir).toBe('0_Common/TableDataJ');
    expect(s.unity.mapDir).toBe('0_Common/TableDataJ');
  });

  it('legacyCopyDir가 null이면 복사 안 함', () => {
    const s = settingsFromLegacy([], null);
    expect(s.unity).toEqual({ copyDir: '', mapDir: '' });
  });
});

describe('copyDirError', () => {
  const withCopy = (copyDir: string): ProjectSettings => ({
    ...settingsFromLegacy([], null),
    unity: { copyDir, mapDir: copyDir },
  });

  it('올바른 값과 빈 값은 통과', () => {
    expect(copyDirError(withCopy('0_Common/TableDataJ'))).toBeNull();
    expect(copyDirError(withCopy(''))).toBeNull();
  });

  it('.. / 절대 경로 / 역슬래시는 안내 문구', () => {
    expect(copyDirError(withCopy('../x'))).toEqual(expect.any(String));
    expect(copyDirError(withCopy('C:/x'))).toEqual(expect.any(String));
    expect(copyDirError(withCopy('/x'))).toEqual(expect.any(String));
    expect(copyDirError(withCopy('a\\b'))).toEqual(expect.any(String));
  });
});
