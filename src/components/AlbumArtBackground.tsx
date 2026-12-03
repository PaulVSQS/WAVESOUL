/**
 * AlbumArtBackground — Carátula a pantalla completa con viñeta suave.
 * Se renderiza entre el fondo 3D y el canvas del visualizador.
 * Precarga candidatos de mayor a menor resolución sin parpadeos.
 */
import { useEffect, useState } from 'react';

interface AlbumArtBackgroundProps {
  /** Lista de URLs candidatas ordenadas de mayor a menor resolución */
  artUrls: string[];
  isActive: boolean;
}

export function AlbumArtBackground({ artUrls, isActive }: AlbumArtBackgroundProps) {
  const [loadedUrl, setLoadedUrl] = useState<string>('');
  const [isLowRes, setIsLowRes] = useState(false);

  useEffect(() => {
    if (!isActive || artUrls.length === 0) {
      return;
    }

    let cancelled = false;

    const tryCandidate = (index: number) => {
      if (cancelled || index >= artUrls.length) return;
      const candidate = artUrls[index];
      if (!candidate) {
        tryCandidate(index + 1);
        return;
      }

      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        // Mientras carga no cambiamos loadedUrl para evitar parpadeos;
        // solo actualizamos cuando una imagen válida termina de cargar.
        setLoadedUrl(candidate);
        setIsLowRes(img.naturalWidth > 0 && img.naturalWidth < 1000);
      };
      img.onerror = () => {
        if (cancelled) return;
        tryCandidate(index + 1);
      };
      img.src = candidate;
    };

    tryCandidate(0);

    return () => {
      cancelled = true;
    };
  }, [artUrls, isActive]);

  const visible = isActive && Boolean(loadedUrl);

  return (
    <div className="album-art-layer" aria-hidden="true">
      <div
        className={`album-art-bg ${isLowRes ? 'album-art-bg--lowres' : ''}`}
        style={{
          backgroundImage: loadedUrl ? `url("${loadedUrl}")` : undefined,
          opacity: visible ? 1 : 0,
        }}
      />
      <div
        className="album-art-vignette"
        style={{ opacity: visible ? 1 : 0 }}
      />
    </div>
  );
}
