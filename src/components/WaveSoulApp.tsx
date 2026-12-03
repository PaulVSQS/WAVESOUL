import { useState, useCallback, useEffect, useRef } from 'react';
import { useAudio } from '../audio/useAudio';
import { BackgroundScene } from '../background/BackgroundScene';
import { VisualizerCanvas } from './VisualizerCanvas';
import { AudioUploader } from './AudioUploader';
import { PlayerControls } from './PlayerControls';
import { AlbumArtBackground } from './AlbumArtBackground';
import { MusicSearch } from './MusicSearch';
import { animateIntro } from '../animation/transitions';
import { extractArtworkFromFile } from '../services/artworkExtractor';
import {
  searchAllMusic,
  fetchPreviewBlob,
  type MusicTrack,
  type SearchAllResult,
} from '../services/musicSearch';

/**
 * WaveSoulApp — Componente raíz que orquesta toda la experiencia.
 *
 * Capas (de atrás hacia adelante):
 * 1. BackgroundScene  (Three.js partículas)
 * 2. AlbumArtBackground (carátula + viñeta — opcional)
 * 3. VisualizerCanvas (Canvas 2D línea ECG)
 * 4. UI (Upload / Controls / Búsqueda de música)
 */
export function WaveSoulApp() {
  const { playerState, controls, processedDataRef } = useAudio();
  const [isAudioLoaded, setIsAudioLoaded] = useState(false);
  const [isContemplative, setIsContemplative] = useState(false);
  const logoRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const mouseTimeoutRef = useRef<number>(0);

  // ── Carátula de álbum ──────────────────────────────────────────────────────
  const [albumArtUrls, setAlbumArtUrls] = useState<string[]>([]);
  const [albumArtActive, setAlbumArtActive] = useState(false);
  const prevArtBlobRef = useRef<string | null>(null);

  // ── Búsqueda de música ─────────────────────────────────────────────────────
  const [showSearch, setShowSearch] = useState(false);
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [trackLoading, setTrackLoading] = useState(false);
  const [loadingText, setLoadingText] = useState<string | undefined>(undefined);
  const [trackError, setTrackError] = useState<string | null>(null);

  // Animación de entrada
  useEffect(() => {
    animateIntro(logoRef.current);
  }, []);

  // Limpiar claves legacy de Spotify del localStorage
  useEffect(() => {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('wavesoul_spotify'))
        .forEach((k) => localStorage.removeItem(k));
    } catch {
      /* ignorar */
    }
  }, []);

  // ── Helpers de carátula ────────────────────────────────────────────────────
  const revokeOldBlobArt = useCallback(() => {
    if (prevArtBlobRef.current?.startsWith('blob:')) {
      URL.revokeObjectURL(prevArtBlobRef.current);
    }
    prevArtBlobRef.current = null;
  }, []);

  // ── Búsqueda de música ─────────────────────────────────────────────────────
  const handleSearch = useCallback(
    async (query: string, signal?: AbortSignal): Promise<SearchAllResult> => {
      return searchAllMusic(query, signal);
    },
    [],
  );

  // ── Selección de pista ─────────────────────────────────────────────────────
  const handleSelectTrack = useCallback(
    async (track: MusicTrack) => {
      const isFull = Boolean(track.fullLength);
      setCurrentTrack(track);
      setTrackError(null);
      setTrackLoading(true);
      setLoadingText(isFull ? 'Cargando canción completa…' : 'Cargando preview…');

      // Actualizar candidatos de carátula y activar fondo automáticamente
      revokeOldBlobArt();
      const candidates = track.album.images.map((img) => img.url).filter(Boolean);
      setAlbumArtUrls(candidates);
      if (candidates.length > 0) {
        setAlbumArtActive(true);
      }

      try {
        if (!track.preview_url) {
          setTrackError('Esta canción no tiene audio disponible. Prueba con otra canción.');
          return;
        }

        const blob = await fetchPreviewBlob(track.preview_url);
        const artistLabel = track.artists.map((a) => a.name).join(', ');
        const file = new File(
          [blob],
          `${track.name} - ${artistLabel}.mp3`,
          { type: blob.type || 'audio/mpeg' },
        );

        await controls.loadFile(file);
        setIsAudioLoaded(true);

        setTimeout(async () => {
          await controls.play();
        }, 300);
      } catch (err) {
        setTrackError(
          err instanceof Error
            ? err.message
            : isFull
              ? 'No se pudo cargar la canción completa de Audius. Intenta con otra.'
              : 'Error al cargar el preview. Intenta con otra canción.',
        );
      } finally {
        setTrackLoading(false);
        setLoadingText(undefined);
      }
    },
    [controls, revokeOldBlobArt],
  );

  // ── Archivo local ──────────────────────────────────────────────────────────
  const handleFileSelected = useCallback(
    async (file: File) => {
      try {
        setTrackError(null);
        setCurrentTrack(null);

        revokeOldBlobArt();
        const art = await extractArtworkFromFile(file);
        if (art) {
          prevArtBlobRef.current = art;
          setAlbumArtUrls([art]);
        } else {
          setAlbumArtUrls([]);
        }
        // No activar carátula automáticamente para archivos locales

        await controls.loadFile(file);
        setIsAudioLoaded(true);
        setTimeout(async () => {
          await controls.play();
        }, 300);
      } catch (error) {
        console.error('Error cargando archivo:', error);
      }
    },
    [controls, revokeOldBlobArt],
  );

  // ── Modo contemplativo ─────────────────────────────────────────────────────
  const toggleContemplative = useCallback(() => {
    setIsContemplative((prev) => !prev);
  }, []);

  useEffect(() => {
    const handleDblClick = () => {
      if (playerState.isLoaded) toggleContemplative();
    };
    window.addEventListener('dblclick', handleDblClick);
    return () => window.removeEventListener('dblclick', handleDblClick);
  }, [playerState.isLoaded, toggleContemplative]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'c' && playerState.isLoaded) {
        if (document.activeElement?.tagName !== 'INPUT') toggleContemplative();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [playerState.isLoaded, toggleContemplative]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const handleMouseMove = () => {
      if (!isContemplative) {
        root.classList.remove('hide-cursor');
        return;
      }
      root.classList.remove('hide-cursor');
      clearTimeout(mouseTimeoutRef.current);
      mouseTimeoutRef.current = window.setTimeout(() => {
        if (isContemplative) root.classList.add('hide-cursor');
      }, 2000);
    };
    if (isContemplative) {
      handleMouseMove();
      window.addEventListener('mousemove', handleMouseMove);
    } else {
      root.classList.remove('hide-cursor');
      clearTimeout(mouseTimeoutRef.current);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      clearTimeout(mouseTimeoutRef.current);
    };
  }, [isContemplative]);

  const hasArt = albumArtUrls.length > 0;
  const nowPlayingThumb =
    currentTrack?.album.images[currentTrack.album.images.length - 1]?.url ||
    currentTrack?.album.images[0]?.url;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div
      className={`wavesoul-root ${isContemplative ? 'contemplative-active' : ''}`}
      id="wavesoul-root"
      ref={rootRef}
    >
      {isContemplative && (
        <div className="contemplative-hint">
          Modo Contemplativo Activo · Presiona C o Doble Clic para volver
        </div>
      )}

      {/* Logo */}
      <div className={`wavesoul-logo ${isContemplative ? 'contemplative-hide' : ''}`} ref={logoRef}>
        <svg className="logo-icon" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M2 16 C4 16, 5 10, 7 10 C9 10, 9 22, 11 22 C13 22, 13 6, 16 6 C19 6, 19 26, 21 26 C23 26, 23 10, 25 10 C27 10, 28 16, 30 16"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
        <span className="logo-text">WAVESOUL</span>
      </div>

      {/* Capa 1: Fondo 3D */}
      <BackgroundScene processedDataRef={processedDataRef} />

      {/* Capa 1.5: Carátula de álbum (opcional, activada por el usuario) */}
      <AlbumArtBackground artUrls={albumArtUrls} isActive={albumArtActive} />

      {/* Capa 2: Línea ECG */}
      <VisualizerCanvas processedDataRef={processedDataRef} />

      {/* Capa 3: UI */}
      <div className="layer-ui">
        {/* Zona de carga de archivo */}
        <AudioUploader
          onFileSelected={handleFileSelected}
          isHidden={isAudioLoaded || isContemplative}
        />

        {/* Controles del reproductor */}
        <PlayerControls
          playerState={playerState}
          controls={controls}
          isContemplative={isContemplative}
        />

        {/* ── Barra de herramientas superior derecha ── */}
        {!isContemplative && (
          <div className="top-toolbar">
            {/* Botón de carátula */}
            <button
              className={`toolbar-btn ${albumArtActive ? 'toolbar-btn-active' : ''} ${!hasArt ? 'toolbar-btn-disabled' : ''}`}
              onClick={() => hasArt && setAlbumArtActive((v) => !v)}
              title={
                hasArt
                  ? albumArtActive
                    ? 'Desactivar carátula de fondo'
                    : 'Activar carátula de fondo'
                  : 'Sin carátula disponible'
              }
            >
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
              </svg>
              <span>Carátula</span>
            </button>

            {/* Botón "Buscar música" */}
            <button
              className={`toolbar-btn ${showSearch ? 'toolbar-btn-active' : ''}`}
              onClick={() => setShowSearch((s) => !s)}
              title="Buscar música (iTunes, Deezer y Audius)"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <span>Buscar música</span>
            </button>
          </div>
        )}

        {/* Panel de búsqueda de música */}
        {showSearch && !isContemplative && (
          <div className="spotify-search-wrapper">
            <MusicSearch
              onSearch={handleSearch}
              onSelectTrack={handleSelectTrack}
              currentTrackId={currentTrack?.id}
              isLoading={trackLoading}
              loadingText={loadingText}
            />

            {trackError && <div className="spotify-search-error">{trackError}</div>}

            {currentTrack && !trackError && (
              <div className="spotify-now-playing">
                {nowPlayingThumb ? (
                  <img src={nowPlayingThumb} alt={currentTrack.name} />
                ) : (
                  <div className="spotify-track-art music-art-placeholder" aria-hidden="true">
                    ♪
                  </div>
                )}
                <div>
                  <span className="spotify-np-title">{currentTrack.name}</span>
                  <span className="spotify-np-artist">
                    {currentTrack.artists.map((a) => a.name).join(', ')}
                  </span>
                </div>
                <span
                  className={`spotify-np-badge ${currentTrack.fullLength ? 'badge-full' : 'badge-preview'}`}
                >
                  {currentTrack.fullLength ? 'Completa' : '30s'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
