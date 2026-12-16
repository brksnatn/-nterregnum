// GDD Bölüm 3 · Sınırlı Doğruluk (Bounded Accuracy) formülleri. Saf fonksiyonlar: zar atmaz.
import type { ArmorWeight, Rules } from './types.ts';

/** Stat modifiyesi: floor((stat − 10) / 2). */
export function statMod(stat: number): number {
  return Math.floor((stat - 10) / 2);
}

/** Ustalık bonusu: 2 + floor((seviye − 1) / 4). */
export function proficiency(level: number): number {
  return 2 + Math.floor((Math.max(1, level) - 1) / 4);
}

/** Zırh tipine göre AC'ye giren DEX modifiyesi: hafif tam, orta en çok +2, ağır plaka +0. */
export function dexToAc(dexMod: number, armor: ArmorWeight | null): number {
  if (armor === 'agir') return 0;
  if (armor === 'orta') return Math.min(dexMod, 2);
  return dexMod; // hafif zırh ya da zırhsız
}

/** AC = 10 + zırh tabanı + DEX* + kalkan (+ affix, rün, pasif). */
export function armorClass(p: {
  armorBase: number;
  dexMod: number;
  armor: ArmorWeight | null;
  shield: number;
  bonus?: number;
}): number {
  return 10 + p.armorBase + dexToAc(p.dexMod, p.armor) + p.shield + (p.bonus ?? 0);
}

/**
 * Maksimum can (D&D 5e sabit ortalama): 1. seviye tam can zarı + CON mod, sonraki her
 * seviye (zar/2 + 1) + CON mod. Seviye başına en az 1.
 */
export function maxHp(hitDie: number, level: number, conMod: number): number {
  let hp = Math.max(1, hitDie + conMod);
  for (let l = 2; l <= level; l++) hp += Math.max(1, Math.floor(hitDie / 2) + 1 + conMod);
  return hp;
}

/** Kurtarma zarı zorluğu: 8 + Prof + saldıranın stat modifiyesi. */
export function saveDc(prof: number, attackerMod: number): number {
  return 8 + prof + attackerMod;
}

export type HitOutcome = 'kritik' | 'isabet' | 'iska' | 'kesin_iska';

/**
 * İsabet kontrolü: Nat 1 kesin ıska, Nat ≥ kritik eşiği (20; Yadigâr ile 19) kesin isabet ve
 * kritik, aksi hâlde toplam ≥ AC isabet.
 */
export function hitOutcome(natural: number, total: number, ac: number, critMin = 20): HitOutcome {
  if (natural === 1) return 'kesin_iska';
  if (natural >= critMin) return 'kritik';
  return total >= ac ? 'isabet' : 'iska';
}

/**
 * Kanlı Sis: `bloody_mist_turn`. turdan itibaren her tur verilen hasar `bloody_mist_pct` kadar
 * daha artar (birikimli): 15. tur ×1.2, 16. tur ×1.4 … Yüzde olarak döner (100 = artış yok).
 */
export function mistPercent(turn: number, rules: Pick<Rules, 'bloody_mist_turn' | 'bloody_mist_pct'>): number {
  if (turn < rules.bloody_mist_turn) return 100;
  return 100 + rules.bloody_mist_pct * (turn - rules.bloody_mist_turn + 1);
}

/**
 * Hasara Kanlı Sis yüzdesini uygular (tamsayı aritmetiği, YUKARI yuvarlar): aşağı yuvarlama
 * 1–4'lük vuruşlarda 15. turdaki %20'yi sıfırlardı; böylece her pozitif hasar sisle en az 1 artar.
 */
export function applyPercent(amount: number, pct: number): number {
  return Math.floor((amount * pct + 99) / 100);
}
