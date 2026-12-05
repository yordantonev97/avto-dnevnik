"""Генерира src/obd/profiles/lexus-rx350-al10.json от OBDb.

Употреба:
  git clone --depth 1 https://github.com/OBDb/Lexus-RX ext/Lexus-RX
  git clone --depth 1 https://github.com/OBDb/Toyota ext/Toyota
  git clone --depth 1 https://github.com/OBDb/SAEJ1979 ext/SAEJ1979
  python3 scripts/build_profile.py ext
"""
import json, re, sys, os
EXT = sys.argv[1] if len(sys.argv) > 1 else 'ext'
OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'obd', 'profiles', 'lexus-rx350-al10.json')
YEAR = 2015
rx = json.load(open(f'{EXT}/Lexus-RX/signalsets/v3/default.json'))['commands']
toy = json.load(open(f'{EXT}/Toyota/signalsets/v3/default.json'))['commands']
sae = json.load(open(f'{EXT}/SAEJ1979/signalsets/v3/default.json'))['commands']

def cmdstr(c):
    (k, v), = c['cmd'].items()
    return (k + v).upper()

def applies(c, year=YEAR):
    f = c.get('filter')
    if not f: return True
    if year in f.get('years', []): return True
    lo = f.get('from'); hi = f.get('to')
    if lo is not None and hi is not None and lo > hi:
        return year >= lo or year <= hi
    if lo is not None and year < lo: return False
    if hi is not None and year > hi: return False
    return lo is not None or hi is not None

def supported(year):
    t = open(f'{EXT}/Lexus-RX/tests/test_cases/{year}/command_support.yaml').read()
    t = t.split('unsupported_commands_by_ecu')[0]
    out = []; cur = None
    for line in t.splitlines():
        m = re.match(r'\s+"([0-9A-F]{3})":', line)
        if m: cur = m.group(1); continue
        m = re.match(r"\s+- '?([^:'\s]+)'?(?::(.*))?$", line)
        if m and cur: out.append((cur, m.group(1)))
    return out

BG = {
 'RX_ENGINE_SPEED': 'Обороти', 'RX_VEHICLE_SPEED': 'Скорост', 'RX_COOLANT_TEMP': 'Охладителна течност',
 'RX_BATTERY_VOLTAGE': 'Напрежение (двигател)', 'RX_MAF': 'Въздух (MAF)', 'RX_CALCULATED_LOAD_7E0': 'Натоварване',
 'RX_SHORT_FT_B1S1': 'STFT банк 1', 'RX_LONG_FT_B1S1': 'LTFT банк 1', 'RX_IGN_ADVANCE': 'Ъгъл на запалване',
 'RX_EOT_V2': 'Масло на двигателя', 'RX_VVTOT': 'Масло (VVT)', 'RX_CATALYST_T_B1S1': 'Катализатор B1S1',
 'RX_CATALYST_T_B1S2': 'Катализатор B1S2', 'RX_ALL_CYLINDERS_MISFIRE_CNT': 'Пропуски общо',
 'SHRTFT1': 'STFT банк 1', 'LONGFT1': 'LTFT банк 1', 'SHRTFT2': 'STFT банк 2', 'LONGFT2': 'LTFT банк 2',
 'VPWR': 'Напрежение', 'ECT': 'Охладителна течност', 'RPM': 'Обороти', 'VSS': 'Скорост', 'MAF': 'Въздух (MAF)',
 'IAT': 'Въздух на входа', 'LOAD_PCT': 'Натоварване', 'TP': 'Дросел', 'CATEMP11': 'Катализатор B1S1', 'CATEMP21': 'Катализатор B2S1',
 'RX_CABIN_T': 'Купе', 'RX_AAT_7C4': 'Навън', 'RX_LAT_G': 'Странично ускорение', 'RX_LNG_G': 'Надлъжно ускорение',
 'RX_STEER_ANGLE': 'Ъгъл на волана', 'RX_TIRE_FL_SPD': 'Колело ПЛ', 'RX_TIRE_FR_SPD': 'Колело ПД', 'RX_TIRE_RL_SPD': 'Колело ЗЛ', 'RX_TIRE_RR_SPD': 'Колело ЗД',
 'TOYOTA_ATF_T_V_10_7E1': 'ATF (2182, вариант А)', 'TOYOTA_ATF_T_V_11': 'ATF (2182, вариант Б)',
 'TOYOTA_ATF_T_V_14_7E1': 'ATF (21D9, вариант А)', 'TOYOTA_ATF_T_V_21_7E1': 'ATF (21D9, вариант Б)',
 'TOYOTA_ODO': 'Километраж', 'TOYOTA_TP_FL': 'Гума ПЛ', 'TOYOTA_TP_FR': 'Гума ПД', 'TOYOTA_TP_RL': 'Гума ЗЛ', 'TOYOTA_TP_RR': 'Гума ЗД',
 'TOYOTA_BAT_V': 'Напрежение (табло)', 'TOYOTA_TP_FL_V3': 'Гума ПЛ', 'TOYOTA_TP_FR_V3': 'Гума ПД', 'TOYOTA_TP_RL_V3': 'Гума ЗЛ', 'TOYOTA_TP_RR_V3': 'Гума ЗД', 'TOYOTA_TP_SPARE_V3': 'Резервна гума', 'TOYOTA_OIL_CHANGE_ODO': 'Км от смяна на масло',
}
GROUP_BY_HDR = {'7E0': 'Двигател', '7E1': 'Скоростна кутия', '7B0': 'ABS / VSC', '7C0': 'Табло', '7C4': 'Климатик', '780': 'Въздушни възглавници', '7D0': 'Ръчна спирачка', '750': 'Гуми'}
FAST = {'7E0.2101', '7E0.010D', '7E1.2182', '7E1.21D9'}
MEDIUM = {'7E0.2128', '7E0.2103', '7E0.2104', '7E0.2151', '7E0.2145', '7E0.0106', '7E0.0107', '7E0.0108', '7E0.0109', '7E0.0110', '7E0.0142', '7E0.0105'}

def sig(s, hdr):
    f = s.get('fmt', {})
    o = {'id': s['id'], 'name': BG.get(s['id'], s.get('name', s['id'])), 'nameEn': s.get('name', s['id']),
         'unit': f.get('unit'), 'bix': f.get('bix', 0), 'len': f['len']}
    for k in ('mul', 'div', 'add', 'min', 'max', 'sign', 'nullmin', 'nullmax'):
        if k in f: o[k] = f[k]
    if 'map' in f: o['map'] = {k: v.get('value', str(v)) if isinstance(v, dict) else v for k, v in f['map'].items()}
    o['group'] = GROUP_BY_HDR.get(hdr, hdr)
    return o

def mk(c, status, src):
    hdr = c.get('hdr', '7E0'); key = f"{hdr}.{cmdstr(c)}"
    tier = 'fast' if key in FAST else 'medium' if key in MEDIUM else 'slow'
    o = {'id': key, 'hdr': hdr, 'rax': c.get('rax') or format(int(hdr, 16) + 8, 'X'), 'cmd': cmdstr(c), 'tier': tier,
         'status': status, 'source': src, 'signals': [sig(s, hdr) for s in c.get('signals', []) if 'fmt' in s and 'len' in s['fmt']]}
    for k in ('fcm1', 'tmo', 'eax'):
        if k in c: o[k] = c[k]
    return o

cmds = {}
sup = set()
for y in (2010, 2013):
    for ecu, spec in supported(y): sup.add((ecu, spec))
for ecu, spec in sorted(sup):
    base = spec.split('|')[0]
    parts = base.split('.')
    if len(parts) == 1:  # standard mode 01 under ecu
        hdr, rax, cmd = ecu, None, parts[0]
        if hdr != '7E0': continue
        cands = [c for c in sae if c.get('hdr', '7E0') == '7E0' and cmdstr(c) == cmd]
        src = 'OBDb/SAEJ1979'
    else:
        hdr = parts[0]; rax = parts[1] if len(parts) == 3 else None; cmd = parts[-1]
        cands = [c for c in rx if c['hdr'] == hdr and cmdstr(c) == cmd and (rax is None or c.get('rax') == rax) and applies(c)]
        src = 'OBDb/Lexus-RX'
    if not cands: continue
    c = cands[0]
    m = mk(c, 'verified', src)
    if m['signals'] and m['id'] not in cmds: cmds[m['id']] = m

# Toyota-wide candidates (unverified on this car)
want = {('7E1', '2182'), ('7E1', '21D9'), ('7E0', '2128'), ('750', '2130'), ('7C0', '2113'), ('7C0', '2141')}
for c in toy:
    k = (c['hdr'], cmdstr(c))
    if k in want and f"{k[0]}.{k[1]}" not in cmds:
        m = mk(c, 'candidate', 'OBDb/Toyota')
        if k == ('7E0', '2128'):
            m['signals'] = [s for s in m['signals'] if s['id'] == 'TOYOTA_ODO']
        if m['signals']: cmds[m['id']] = m

prof = {
  'id': 'lexus-rx350-al10', 'name': 'Lexus RX350 (AL10, 2010–2015, 2GR-FE, U660E)', 'protocol': '6',
  'license': 'Signal definitions derived from OBDb (https://github.com/OBDb), CC BY-SA 4.0',
  'commands': list(cmds.values())
}
json.dump(prof, open(OUT, 'w'), ensure_ascii=False, indent=1)
from collections import Counter
print(len(prof['commands']), 'commands', sum(len(c['signals']) for c in prof['commands']), 'signals')
print(Counter((c['hdr'], c['status']) for c in prof['commands']))
print(Counter(c['tier'] for c in prof['commands']))
