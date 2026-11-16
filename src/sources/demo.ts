import { MediaDetail, MediaItem, SourceAdapter } from '../types';

const DEMO_ITEMS: MediaItem[] = [
  {
    id: 'demo-bbb',
    title: 'Big Buck Bunny (HLS Test)',
    url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
    poster: 'https://peach.blender.org/wp-content/uploads/title_anouncement.jpg?x11217',
    year: '2008',
    quality: '1080p',
    rating: '8.5',
  },
  {
    id: 'demo-sintel',
    title: 'Sintel (HLS Test)',
    url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
    poster: 'https://durian.blender.org/wp-content/uploads/2010/06/sintel_poster.jpg',
    year: '2010',
    quality: '1080p',
    rating: '8.8',
  },
  {
    id: 'demo-tears',
    title: 'Tears of Steel (HLS Test)',
    url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
    poster: 'https://mango.blender.org/wp-content/uploads/2012/09/01_thom_celia_bridge.jpg',
    year: '2012',
    quality: '4K / HD',
    rating: '8.1',
  },
];

export const demoAdapter: SourceAdapter = {
  id: 'demo',
  getCategories() {
    return [{ id: 'all', name: 'Tümü', path: '' }];
  },
  async fetchHome(): Promise<MediaItem[]> {
    return DEMO_ITEMS;
  },
  async search(_baseUrl: string, query: string): Promise<MediaItem[]> {
    const q = query.trim().toLowerCase();
    if (!q) return DEMO_ITEMS;
    return DEMO_ITEMS.filter((item) => item.title.toLowerCase().includes(q));
  },
  async fetchDetail(_baseUrl: string, item: MediaItem): Promise<MediaDetail> {
    return {
      id: item.id,
      title: item.title,
      poster: item.poster,
      description: 'Tizen TV HLS oynatıcı ve kumanda navigasyonunu test etmek için örnek yayın.',
      year: item.year,
      rating: item.rating,
      duration: '10 dk',
      ageRating: 'Genel İzleyici',
      quality: item.quality,
      category: 'Test Yayınları',
      genres: ['Test', 'Animasyon', 'HLS'],
      streams: [
        {
          label: 'Otomatik (HLS)',
          url: item.url,
          type: 'hls',
        },
      ],
    };
  },
};
