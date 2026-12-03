/**
 * MusicSearch — Buscador de canciones usando iTunes/Deezer (previews 30s)
 * y Audius (canciones completas de música independiente).
 *
 * Muestra ambos grupos separados con sus encabezados y badges propios.
 */
import { useState, useCallback, useRef, useEffect } from 'react';
import type { MusicTrack, SearchAllResult } from '../services/musicSearch';

interface MusicSearchProps {
  onSearch: (query: string, signal?: AbortSignal) => Promise<SearchAllResult>;
  onSelectTrack: (track: MusicTrack) => void;
  currentTrackId?: string | null;
  isLoading?: boolean;
  loadingText?: string;
}

export function MusicSearch({
  onSearch,
  onSelectTrack,
  currentTrackId,
  isLoading,
  loadingText,
}: MusicSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchAllResult>({ catalog: [], audius: [] });
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showResults, setShowResults] = useState(false);

  const debounceRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const totalCount = results.catalog.length + results.audius.length;

  const doSearch = useCallback(
    async (q: string) => {
      abortControllerRef.current?.abort();

      if (!q.trim()) {
        setResults({ catalog: [], audius: [] });
        setShowResults(false);
        setSearching(false);
        setError(null);
        return;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setSearching(true);
      setError(null);

      try {
        const data = await onSearch(q, controller.signal);
        if (controller.signal.aborted) return;
        setResults(data);
        setShowResults(true);
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') {
          return;
        }
        setError(e instanceof Error ? e.message : 'Error al buscar. Intenta de nuevo.');
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    },
    [onSearch],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value;
      setQuery(val);
      clearTimeout(debounceRef.current);
      abortControllerRef.current?.abort();
      debounceRef.current = window.setTimeout(() => doSearch(val), 450);
    },
    [doSearch],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        clearTimeout(debounceRef.current);
        doSearch(query);
      }
      if (e.key === 'Escape') setShowResults(false);
    },
    [doSearch, query],
  );

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowResults(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => {
      document.removeEventListener('mousedown', handler);
      clearTimeout(debounceRef.current);
      abortControllerRef.current?.abort();
    };
  }, []);

  function formatDuration(ms: number): string {
    if (!ms) return '';
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function renderTrackRow(track: MusicTrack) {
    const thumb = track.album.images[track.album.images.length - 1]?.url || track.album.images[0]?.url;
    const isFull = Boolean(track.fullLength);
    const artistNames = track.artists.map((a) => a.name).join(', ');

    return (
      <button
        key={track.id}
        className={`spotify-track-row ${track.id === currentTrackId ? 'active' : ''}`}
        onClick={() => {
          onSelectTrack(track);
          setShowResults(false);
        }}
      >
        {thumb ? (
          <img
            className="spotify-track-art"
            src={thumb}
            alt={track.album.name || track.name}
            loading="lazy"
          />
        ) : (
          <div className="spotify-track-art music-art-placeholder" aria-hidden="true">
            ♪
          </div>
        )}

        <div className="spotify-track-info">
          <span className="spotify-track-name">{track.name}</span>
          <span className="spotify-track-artist">
            {artistNames}
            {track.album.name ? ` · ${track.album.name}` : ''}
          </span>
        </div>

        <div className="spotify-track-meta">
          <span className="spotify-track-duration">{formatDuration(track.duration_ms)}</span>
          <span
            className={`spotify-no-preview-badge ${isFull ? 'badge-full' : 'badge-preview'}`}
            title={isFull ? 'Canción completa en Audius' : `Preview de 30 s (${track.source})`}
          >
            {isFull ? 'Completa' : '30s'}
          </span>
        </div>
      </button>
    );
  }

  return (
    <div className="spotify-search-container" ref={containerRef}>
      {/* Barra de búsqueda */}
      <div className="spotify-search-bar">
        <svg
          className="spotify-icon"
          viewBox="0 0 24 24"
          fill="currentColor"
          style={{ color: 'var(--ws-accent-light)' }}
        >
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
        </svg>

        <input
          type="text"
          className="spotify-search-input"
          placeholder="Buscar canción o artista..."
          value={query}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={() => totalCount > 0 && setShowResults(true)}
          autoComplete="off"
          spellCheck={false}
        />

        {(searching || isLoading) && <div className="spotify-search-spinner" />}
      </div>

      {/* Estado de carga de canción */}
      {isLoading && loadingText && (
        <div className="music-loading-status">{loadingText}</div>
      )}

      {/* Mensaje de error */}
      {error && <div className="spotify-search-error">{error}</div>}

      {/* Resultados agrupados */}
      {showResults && totalCount > 0 && (
        <div className="spotify-results-panel">
          {results.catalog.length > 0 && (
            <>
              <div className="music-group-header">Catálogo (preview de 30 s)</div>
              {results.catalog.map(renderTrackRow)}
            </>
          )}

          {results.audius.length > 0 && (
            <>
              <div className="music-group-header">Canciones completas (Audius)</div>
              {results.audius.map(renderTrackRow)}
            </>
          )}
        </div>
      )}

      {/* Sin resultados */}
      {showResults && totalCount === 0 && !searching && query.trim() && (
        <div className="spotify-results-panel spotify-no-results">
          No se encontraron resultados para &quot;{query}&quot;
        </div>
      )}

      {/* Nota discreta sobre duración */}
      <p className="music-search-disclaimer">
        Las canciones de catálogos comerciales se limitan a 30 s. Las de Audius se reproducen completas.
      </p>
    </div>
  );
}
