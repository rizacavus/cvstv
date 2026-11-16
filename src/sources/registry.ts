import { SourceAdapter, SourceConfig } from '../types';
import { demoAdapter } from './demo';
import { diziyouAdapter } from './diziyou';
import { fullhdFilmizleseneAdapter } from './fullhdfilmizlesene';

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
    id: 'demo',
    name: 'Demo HLS (Test)',
    baseUrl: 'https://test-streams.mux.dev',
    enabled: true,
    description: 'TV oynatıcı ve kumanda testi için yerleşik HLS yayınları',
  },
];

const ADAPTERS: Record<string, SourceAdapter> = {
  fullhdfilmizlesene: fullhdFilmizleseneAdapter,
  diziyou: diziyouAdapter,
  demo: demoAdapter,
};

export function getAdapter(sourceId: string): SourceAdapter | undefined {
  return ADAPTERS[sourceId];
}
