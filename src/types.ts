export interface SourceConfig {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  description?: string;
}

export interface MediaItem {
  id: string;
  title: string;
  url: string;
  poster: string;
  year?: string;
  quality?: string;
  rating?: string;
}

export interface SubtitleTrack {
  label: string;
  url: string;
}

export interface VideoStream {
  label: string;
  url: string;
  type: 'hls' | 'mp4' | 'iframe';
  subtitles?: SubtitleTrack[];
}

export interface EpisodeItem {
  title: string;
  url: string;
}

export interface SeasonGroup {
  name: string;
  url: string;
}

export interface MediaDetail {
  id: string;
  title: string;
  poster: string;
  description: string;
  year?: string;
  rating?: string;
  duration?: string;
  ageRating?: string;
  quality?: string;
  category?: string;
  genres?: string[];
  director?: string;
  cast?: string;
  language?: string;
  streams: VideoStream[];
  seasons?: SeasonGroup[];
  activeSeasonUrl?: string;
  episodes?: EpisodeItem[];
}

export interface CategoryItem {
  id: string;
  name: string;
  path: string;
}

export interface SourceAdapter {
  id: string;
  getCategories?(): CategoryItem[];
  fetchHome(baseUrl: string, page?: number): Promise<MediaItem[]>;
  fetchCategory?(baseUrl: string, categoryPath: string, page?: number): Promise<MediaItem[]>;
  search(baseUrl: string, query: string): Promise<MediaItem[]>;
  fetchDetail(baseUrl: string, item: MediaItem): Promise<MediaDetail>;
  fetchSeasonEpisodes?(baseUrl: string, seasonUrl: string): Promise<EpisodeItem[]>;
  fetchEpisodeStreams?(baseUrl: string, episodeUrl: string): Promise<VideoStream[]>;
}
