import { SourceAdapter, SourceConfig } from '../types';
import { demoAdapter } from './demo';
import { diziboxAdapter } from './dizibox';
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
    id: 'dizibox',
    name: 'DiziBOX',
    baseUrl: 'https://www.dizibox.live',
    enabled: true,
    description: 'Yabancı ve yerli dizi kaynağı (adresi ayarlardan güncellenebilir)',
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
  dizibox: diziboxAdapter,
  demo: demoAdapter,
};

export function getAdapter(sourceId: string): SourceAdapter | undefined {
  return ADAPTERS[sourceId];
}
