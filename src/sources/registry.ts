import { SourceAdapter, SourceConfig } from '../types';
import { canlitvAdapter } from './canlitv';
import { demoAdapter } from './demo';
import { dizilifeAdapter } from './dizilife';
import { diziyouAdapter } from './diziyou';
import { fullhdFilmizleseneAdapter } from './fullhdfilmizlesene';
import { kultfilmlerAdapter } from './kultfilmler';
import { radyoAdapter } from './radyo';

export const DEFAULT_SOURCES: SourceConfig[] = [
  {
    id: 'canlitv',
    name: 'Canlı TV',
    baseUrl: 'https://tr.canlitv.watch',
    enabled: true,
    description: 'Ulusal, haber, spor, çocuk ve belgesel canlı TV kanalları',
  },
  {
    id: 'fullhdfilmizlesene',
    name: 'Filmler',
    baseUrl: 'https://www.fullhdfilmizlesene.now',
    enabled: true,
    description: 'Ana film kaynağı (adresi ayarlardan güncellenebilir)',
  },
  {
    id: 'diziyou',
    name: 'Dizi',
    baseUrl: 'https://www.diziyou.love',
    enabled: true,
    description: 'Doğrudan HLS ve Türkçe altyazılı yabancı dizi kaynağı',
  },
  {
    id: 'dizilife',
    name: 'Dizi & Film',
    baseUrl: 'https://dizi86.life',
    enabled: true,
    description: 'Hem dizi hem film kaynağı (domain numarası +1 ile hızlı güncellenir)',
  },
  {
    id: 'radyo',
    name: 'Radyo',
    baseUrl: 'https://www.canliradyodinle.fm',
    enabled: true,
    description: 'Kategorilere göre canlı radyo istasyonları',
  },
  {
    id: 'kultfilmler',
    name: 'Kült Filmler',
    baseUrl: 'https://kultfilmler.net',
    enabled: false,
    description: 'Türkçe altyazılı seçkin film ve aile/animasyon arşivi',
  },
];

const ADAPTERS: Record<string, SourceAdapter> = {
  canlitv: canlitvAdapter,
  radyo: radyoAdapter,
  fullhdfilmizlesene: fullhdFilmizleseneAdapter,
  diziyou: diziyouAdapter,
  kultfilmler: kultfilmlerAdapter,
  dizilife: dizilifeAdapter,
  demo: demoAdapter,
};

export function getAdapter(sourceId: string): SourceAdapter | undefined {
  return ADAPTERS[sourceId];
}
