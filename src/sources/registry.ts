import { SourceAdapter, SourceConfig } from '../types';
import { demoAdapter } from './demo';
import { diziyouAdapter } from './diziyou';
import { fullhdFilmizleseneAdapter } from './fullhdfilmizlesene';
import { kultfilmlerAdapter } from './kultfilmler';

export const DEFAULT_SOURCES: SourceConfig[] = [
  {
    id: 'fullhdfilmizlesene',
    name: 'FullHDFilmizlesene',
    baseUrl: 'https://www.fullhdfilmizlesene.now',
    enabled: true,
    description: 'Ana film kaynağı (adresi ayarlardan güncellenebilir)',
  },
  {
    id: 'diziyou',
    name: 'DiziYOU',
    baseUrl: 'https://www.diziyou.one',
    enabled: true,
    description: 'Doğrudan HLS ve Türkçe altyazılı yabancı dizi kaynağı',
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
  fullhdfilmizlesene: fullhdFilmizleseneAdapter,
  diziyou: diziyouAdapter,
  kultfilmler: kultfilmlerAdapter,
  demo: demoAdapter,
};

export function getAdapter(sourceId: string): SourceAdapter | undefined {
  return ADAPTERS[sourceId];
}
