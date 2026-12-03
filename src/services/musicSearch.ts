/**
 * musicSearch.ts — Búsqueda de música gratuita sin cuentas ni credenciales.
 *
 * Fuentes:
 *  1. iTunes Search API (países US, DO, ES + attribute=songTerm) → previews de 30 s
 *  2. Deezer API pública → previews de 30 s
 *  3. Audius REST API (descubrimiento dinámico desde api.audius.co) → canciones completas
 */

// ─── Interfaz pública ─────────────────────────────────────────────────────────

export interface MusicTrack {
  id: string;
  name: string;
  artists: { name: string }[];
  album: {
    name: string;
    /** Lista ordenada de mayor a menor resolución */
    images: { url: string; width: number; height: number }[];
  };
  preview_url: string | null;
  duration_ms: number;
  source: 'itunes' | 'deezer' | 'audius';
  /** true cuando la canción se reproduce completa (Audius) */
  fullLength?: boolean;
}

export interface SearchAllResult {
  catalog: MusicTrack[];
  audius: MusicTrack[];
}

// ─── Metadatos internos de ranking ────────────────────────────────────────────

interface RankingMeta {
  sourceIndex: number;
  popularityBonus: number;
}

const trackRankingMeta = new WeakMap<MusicTrack, RankingMeta>();

function setTrackMeta(track: MusicTrack, meta: RankingMeta): void {
  trackRankingMeta.set(track, meta);
}

function getTrackMeta(track: MusicTrack): RankingMeta {
  return trackRankingMeta.get(track) ?? { sourceIndex: 50, popularityBonus: 0 };
}

// ─── Normalización y caché ────────────────────────────────────────────────────

const searchCache = new Map<string, MusicTrack[]>();
const audiusCache = new Map<string, MusicTrack[]>();
let cachedAudiusHost: string | null = null;

const UNWANTED_VERSION_TERMS = [
  'karaoke',
  'tribute',
  'tributo',
  'cover',
  'instrumental',
  'remix',
  'lullaby',
  'rockabye',
  '8-bit',
  'ringtone',
  'workout',
  'meditar',
  'dormir',
];

function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDedupeKey(track: MusicTrack): string {
  const title = normalizeText(track.name)
    .replace(/[¡!¿?.,'"()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const primaryArtist = normalizeText(track.artists[0]?.name ?? '')
    .replace(/[¡!¿?.,'"()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `${title}::${primaryArtist}`;
}

// ─── iTunes ───────────────────────────────────────────────────────────────────

interface ITunesResult {
  trackId: number;
  trackName: string;
  artistName: string;
  collectionName: string;
  previewUrl: string | null;
  trackTimeMillis: number;
  artworkUrl100: string;
}

function buildITunesImages(artworkUrl100: string): { url: string; width: number; height: number }[] {
  if (!artworkUrl100) return [];
  const sizes = [3000, 1400, 1000, 600];
  const images = sizes.map((size) => ({
    url: artworkUrl100.replace(/\d+x\d+bb/i, `${size}x${size}bb`),
    width: size,
    height: size,
  }));
  images.push({ url: artworkUrl100, width: 100, height: 100 });
  return images;
}

function mapITunesTrack(r: ITunesResult, index: number): MusicTrack {
  const track: MusicTrack = {
    id: `itunes-${r.trackId}`,
    name: r.trackName,
    artists: [{ name: r.artistName }],
    album: {
      name: r.collectionName ?? '',
      images: buildITunesImages(r.artworkUrl100 ?? ''),
    },
    preview_url: r.previewUrl ?? null,
    duration_ms: r.trackTimeMillis ?? 0,
    source: 'itunes',
    fullLength: false,
  };
  setTrackMeta(track, {
    sourceIndex: index,
    popularityBonus: Math.max(0, 35 - index * 1.2),
  });
  return track;
}

async function searchITunes(
  query: string,
  country: string,
  attribute?: string,
  signal?: AbortSignal,
): Promise<MusicTrack[]> {
  const params = new URLSearchParams({
    term: query,
    media: 'music',
    entity: 'song',
    limit: '50',
    country,
  });
  if (attribute) {
    params.set('attribute', attribute);
  }

  const res = await fetch(`/itunes-api/search?${params}`, { signal });
  if (!res.ok) throw new Error(`iTunes (${country}) respondió ${res.status}`);

  const data = await res.json();
  const results: ITunesResult[] = data.results ?? [];
  return results.map((r, i) => mapITunesTrack(r, i));
}

// ─── Deezer ───────────────────────────────────────────────────────────────────

interface DeezerTrack {
  id: number;
  title: string;
  preview: string;
  duration: number;
  rank?: number;
  artist: { name: string };
  album: {
    title: string;
    cover_xl?: string;
    cover_big?: string;
    cover_medium?: string;
    cover_small?: string;
  };
}

function mapDeezerTrack(r: DeezerTrack, index: number): MusicTrack {
  const images: { url: string; width: number; height: number }[] = [];
  if (r.album?.cover_xl)     images.push({ url: r.album.cover_xl,     width: 1000, height: 1000 });
  if (r.album?.cover_big)    images.push({ url: r.album.cover_big,    width: 500,  height: 500  });
  if (r.album?.cover_medium) images.push({ url: r.album.cover_medium, width: 250,  height: 250  });
  if (r.album?.cover_small)  images.push({ url: r.album.cover_small,  width: 56,   height: 56   });

  const track: MusicTrack = {
    id: `deezer-${r.id}`,
    name: r.title,
    artists: [{ name: r.artist?.name ?? 'Artista desconocido' }],
    album: {
      name: r.album?.title ?? '',
      images,
    },
    preview_url: r.preview || null,
    duration_ms: (r.duration ?? 0) * 1000,
    source: 'deezer',
    fullLength: false,
  };

  const rankBoost = Math.min(70, (r.rank ?? 0) / 14000);
  const posBoost = Math.max(0, 35 - index * 1.2);
  setTrackMeta(track, {
    sourceIndex: index,
    popularityBonus: rankBoost + posBoost * 0.5,
  });

  return track;
}

async function searchDeezer(query: string, signal?: AbortSignal): Promise<MusicTrack[]> {
  const params = new URLSearchParams({ q: query, limit: '50' });
  const res = await fetch(`/deezer-api/search?${params}`, { signal });
  if (!res.ok) throw new Error(`Deezer respondió ${res.status}`);

  const data = await res.json();
  const results: DeezerTrack[] = data.data ?? [];
  return results.map((r, i) => mapDeezerTrack(r, i));
}

// ─── Audius (canciones completas) ─────────────────────────────────────────────

interface AudiusTrackRaw {
  id: string;
  title: string;
  duration: number;
  genre?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  user?: {
    name?: string;
    handle?: string;
  };
  artwork?: {
    '1000x1000'?: string;
    '480x480'?: string;
    '150x150'?: string;
  } | null;
}

/**
 * Obtiene dinámicamente un host de descubrimiento recomendado desde api.audius.co.
 */
export async function getAudiusHost(signal?: AbortSignal): Promise<string> {
  if (cachedAudiusHost) return cachedAudiusHost;

  try {
    const res = await fetch('https://api.audius.co', { signal });
    if (res.ok) {
      const json = await res.json();
      const hosts: string[] = Array.isArray(json?.data) ? json.data : [];
      if (hosts.length > 0 && typeof hosts[0] === 'string') {
        cachedAudiusHost = hosts[0].replace(/\/$/, '');
        return cachedAudiusHost;
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    // Fallback al endpoint principal
  }

  cachedAudiusHost = 'https://api.audius.co';
  return cachedAudiusHost;
}

/**
 * Construye la URL oficial de stream de Audius para un track ID.
 */
export async function getAudiusStreamUrl(trackId: string): Promise<string> {
  const cleanId = trackId.replace(/^audius-/, '');
  const host = await getAudiusHost();
  return `${host}/v1/tracks/${encodeURIComponent(cleanId)}/stream?app_name=WaveSoul`;
}

function mapAudiusTrack(r: AudiusTrackRaw, host: string): MusicTrack {
  const images: { url: string; width: number; height: number }[] = [];
  if (r.artwork?.['1000x1000']) {
    images.push({ url: r.artwork['1000x1000'], width: 1000, height: 1000 });
  }
  if (r.artwork?.['480x480']) {
    images.push({ url: r.artwork['480x480'], width: 480, height: 480 });
  }
  if (r.artwork?.['150x150']) {
    images.push({ url: r.artwork['150x150'], width: 150, height: 150 });
  }

  const artistName = r.user?.name || r.user?.handle || 'Artista en Audius';

  return {
    id: `audius-${r.id}`,
    name: r.title,
    artists: [{ name: artistName }],
    album: {
      name: r.genre ? `Audius · ${r.genre}` : 'Audius',
      images,
    },
    preview_url: `${host}/v1/tracks/${encodeURIComponent(r.id)}/stream?app_name=WaveSoul`,
    duration_ms: (r.duration ?? 0) * 1000,
    source: 'audius',
    fullLength: true,
  };
}

/**
 * Busca canciones completas en Audius sin API key.
 */
export async function searchAudiusTracks(
  query: string,
  limit = 12,
  signal?: AbortSignal,
): Promise<MusicTrack[]> {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return [];

  if (signal?.aborted) {
    throw new DOMException('Búsqueda cancelada', 'AbortError');
  }

  const cached = audiusCache.get(normalizedQuery);
  if (cached) {
    return cached.slice(0, limit);
  }

  const host = await getAudiusHost(signal);
  const params = new URLSearchParams({
    query: query.trim(),
    app_name: 'WaveSoul',
  });

  const res = await fetch(`${host}/v1/tracks/search?${params}`, { signal });
  if (!res.ok) {
    throw new Error(`Audius respondió ${res.status}`);
  }

  const json = await res.json();
  const rawTracks: AudiusTrackRaw[] = Array.isArray(json?.data) ? json.data : [];

  const mapped = rawTracks
    .filter((t) => Boolean(t.id) && t.is_streamable !== false && !t.is_stream_gated)
    .map((t) => mapAudiusTrack(t, host));

  audiusCache.set(normalizedQuery, mapped);
  return mapped.slice(0, limit);
}

// ─── Ranking y deduplicación (catálogo comercial) ─────────────────────────────

function scoreTrack(
  track: MusicTrack,
  normalizedQuery: string,
  queryWords: string[],
): number {
  const title = normalizeText(track.name);
  const artists = normalizeText(track.artists.map((a) => a.name).join(' '));
  const album = normalizeText(track.album.name);
  const titleArtist = `${title} ${artists}`;
  const combined = `${titleArtist} ${album}`;

  let score = 0;
  let matchedWords = 0;
  let matchedInTitleArtist = 0;

  for (const word of queryWords) {
    if (combined.includes(word)) {
      matchedWords++;
      score += 30;
    }
    if (titleArtist.includes(word)) {
      matchedInTitleArtist++;
    }
    if (title.includes(word)) {
      score += 35;
    }
    if (artists.includes(word)) {
      score += 25;
    }
  }

  if (queryWords.length > 0 && matchedInTitleArtist === queryWords.length) {
    score += 120;
  } else if (queryWords.length > 0 && matchedWords === queryWords.length) {
    score += 50;
  }

  if (title === normalizedQuery) {
    score += 220;
  } else if (title.includes(normalizedQuery)) {
    score += 130;
  }

  if (titleArtist.includes(normalizedQuery)) {
    score += 80;
  }

  const meta = getTrackMeta(track);
  score += meta.popularityBonus;

  for (const term of UNWANTED_VERSION_TERMS) {
    if (!normalizedQuery.includes(term)) {
      const regex = new RegExp(`\\b${term}\\b`, 'i');
      if (regex.test(title) || regex.test(album) || regex.test(artists)) {
        score -= 180;
      }
    }
  }

  return score;
}

function deduplicateTracks(tracks: MusicTrack[]): MusicTrack[] {
  const map = new Map<string, MusicTrack>();

  for (const track of tracks) {
    const key = normalizeDedupeKey(track);
    const existing = map.get(key);

    if (!existing) {
      map.set(key, track);
      continue;
    }

    const existingHasPreview = Boolean(existing.preview_url);
    const currentHasPreview = Boolean(track.preview_url);

    let winner = existing;
    if (currentHasPreview && !existingHasPreview) {
      winner = track;
    } else if (currentHasPreview === existingHasPreview) {
      const existingMaxWidth = existing.album.images[0]?.width ?? 0;
      const currentMaxWidth = track.album.images[0]?.width ?? 0;
      if (currentMaxWidth > existingMaxWidth) {
        winner = track;
      }
    }

    const existingMeta = getTrackMeta(existing);
    const currentMeta = getTrackMeta(track);
    setTrackMeta(winner, {
      sourceIndex: Math.min(existingMeta.sourceIndex, currentMeta.sourceIndex),
      popularityBonus: Math.max(existingMeta.popularityBonus, currentMeta.popularityBonus),
    });

    map.set(key, winner);
  }

  return Array.from(map.values());
}

// ─── API pública ──────────────────────────────────────────────────────────────

/**
 * Busca canciones en paralelo en iTunes (US, DO, ES y songTerm) y Deezer.
 * Deduplica, ordena por relevancia, descarta pistas sin preview y usa caché.
 */
export async function searchTracks(
  query: string,
  limit = 30,
  signal?: AbortSignal,
): Promise<MusicTrack[]> {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return [];

  if (signal?.aborted) {
    throw new DOMException('Búsqueda cancelada', 'AbortError');
  }

  const cached = searchCache.get(normalizedQuery);
  if (cached) {
    return cached.slice(0, limit);
  }

  const tasks = [
    searchITunes(normalizedQuery, 'US', undefined, signal),
    searchITunes(normalizedQuery, 'DO', undefined, signal),
    searchITunes(normalizedQuery, 'ES', undefined, signal),
    searchITunes(normalizedQuery, 'US', 'songTerm', signal),
    searchDeezer(normalizedQuery, signal),
  ];

  const settled = await Promise.allSettled(tasks);

  if (signal?.aborted) {
    throw new DOMException('Búsqueda cancelada', 'AbortError');
  }

  const allTracks: MusicTrack[] = [];
  let succeededCount = 0;

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      succeededCount++;
      allTracks.push(...outcome.value);
    } else if (
      outcome.reason instanceof DOMException &&
      outcome.reason.name === 'AbortError'
    ) {
      throw outcome.reason;
    }
  }

  if (succeededCount === 0) {
    throw new Error(
      'No se pudo conectar con los servicios de búsqueda. Verifica tu conexión e inténtalo de nuevo.',
    );
  }

  const deduplicated = deduplicateTracks(allTracks).filter((t) => Boolean(t.preview_url));
  const queryWords = normalizedQuery.split(' ').filter(Boolean);

  const ranked = deduplicated
    .map((track) => ({
      track,
      score: scoreTrack(track, normalizedQuery, queryWords),
    }))
    .sort((a, b) => b.score - a.score)
    .map((item) => item.track);

  const finalResults = ranked.slice(0, 30);
  searchCache.set(normalizedQuery, finalResults);

  return finalResults.slice(0, limit);
}

/**
 * Busca en paralelo en el catálogo comercial (iTunes/Deezer) y en Audius
 * sin mezclar los rankings de ambos grupos.
 */
export async function searchAllMusic(
  query: string,
  signal?: AbortSignal,
): Promise<SearchAllResult> {
  if (!normalizeText(query)) {
    return { catalog: [], audius: [] };
  }

  const [catalogOutcome, audiusOutcome] = await Promise.allSettled([
    searchTracks(query, 30, signal),
    searchAudiusTracks(query, 12, signal),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Búsqueda cancelada', 'AbortError');
  }

  for (const outcome of [catalogOutcome, audiusOutcome]) {
    if (
      outcome.status === 'rejected' &&
      outcome.reason instanceof DOMException &&
      outcome.reason.name === 'AbortError'
    ) {
      throw outcome.reason;
    }
  }

  const catalog = catalogOutcome.status === 'fulfilled' ? catalogOutcome.value : [];
  const audius = audiusOutcome.status === 'fulfilled' ? audiusOutcome.value : [];

  if (
    catalogOutcome.status === 'rejected' &&
    audiusOutcome.status === 'rejected'
  ) {
    throw new Error(
      'No se pudo conectar con los servicios de búsqueda. Verifica tu conexión e inténtalo de nuevo.',
    );
  }

  return { catalog, audius };
}

/**
 * Descarga el audio (preview o canción completa de Audius) como Blob.
 * Intenta fetch directo; si hay error CORS o de red, reintenta vía /audio-proxy.
 */
export async function fetchPreviewBlob(url: string): Promise<Blob> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (res.ok) return res.blob();
  } catch {
    // Continuar con proxy
  }

  const proxyUrl = `/audio-proxy?url=${encodeURIComponent(url)}`;
  let proxyRes: Response;
  try {
    proxyRes = await fetch(proxyUrl);
  } catch (err) {
    throw new Error(
      `No se pudo descargar el audio (red). Verifica tu conexión. Detalle: ${(err as Error).message}`,
      { cause: err },
    );
  }

  if (!proxyRes.ok) {
    throw new Error(
      `Error al descargar el audio (proxy ${proxyRes.status}). Intenta con otra canción.`,
    );
  }

  return proxyRes.blob();
}
