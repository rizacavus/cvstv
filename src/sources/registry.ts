import { SourceAdapter, SourceConfig } from '../types';
import { canlitvAdapter } from './canlitv';
import { demoAdapter } from './demo';
import { dizilifeAdapter } from './dizilife';
import { diziyouAdapter } from './diziyou';
import { fullhdFilmizleseneAdapter } from './fullhdfilmizlesene';
import { kultfilmlerAdapter } from './kultfilmler';

export const DEFAULT_SOURCES: SourceConfig[] = [
  {
    id: 'canlitv',
    name: 'Canlı TV',
    baseUrl: 'https://tr.canlitv.watch',
    enabled: true,
    description: 'Ulusal, haber, spor, çocuk ve belgesel canlı TV kanalları',
  },
  {
    id: 'diziyou',
    name: 'Diziler',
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
    id: 'fullhdfilmizlesene',
    name: 'Filmler',
    baseUrl: 'https://www.fullhdfilmizlesene.now',
    enabled: true,
    description: 'Ana film kaynağı (adresi ayarlardan güncellenebilir)',
  },
  {
    id: 'kultfilmler',
    name: 'Kült Filmler',
    baseUrl: 'https://kultfilmler.net',
    enabled: true,
    description: 'Türkçe altyazılı seçkin film ve aile/animasyon arşivi',
  },
];

const ADAPTERS: Record<string, SourceAdapter> = {
  canlitv: canlitvAdapter,
  fullhdfilmizlesene: fullhdFilmizleseneAdapter,
  diziyou: diziyouAdapter,
  kultfilmler: kultfilmlerAdapter,
  dizilife: dizilifeAdapter,
  demo: demoAdapter,
};

export function getAdapter(sourceId: string): SourceAdapter | undefined {
  return ADAPTERS[sourceId];
}
