import React, { useEffect, useRef, useState } from 'react';

interface LivePreviewProps {
  activeChallenge?: string;
  isStreaming: boolean;
}

export const LivePreview: React.FC<LivePreviewProps> = ({ activeChallenge, isStreaming }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  useEffect(() => {
    let currentStream: MediaStream | null = null;

    async function setupCamera() {
      if (!isStreaming) return;
      try {
        currentStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
          audio: false,
        });
        if (videoRef.current) {
          videoRef.current.srcObject = currentStream;
        }
      } catch (err) {
        setStreamError('Unable to access webcam. Please check permissions.');
        console.error(err);
      }
    }

    setupCamera();

    return () => {
      if (currentStream) {
        currentStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [isStreaming]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-xl">
      {/* Header Bar */}
      <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2 bg-zinc-950/60">
        <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
          Live Camera Feed
        </span>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse"></span>
          {isStreaming ? 'Active' : 'Standby'}
        </span>
      </div>

      {/* Video Viewport & Landmark Canvas */}
      <div className="relative aspect-video bg-zinc-950 flex items-center justify-center">
        {streamError ? (
          <p className="text-sm text-red-400 px-4 text-center">{streamError}</p>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover transform -scale-x-100"
            />
            {/* Canvas overlay for MediaPipe landmarks / bounding box */}
            <canvas
              ref={canvasRef}
              className="absolute inset-0 h-full w-full pointer-events-none transform -scale-x-100"
            />
          </>
        )}

        {/* Current Challenge Overlay Tag */}
        {activeChallenge && (
          <div className="absolute bottom-3 left-3 rounded-md bg-black/70 backdrop-blur-md px-3 py-1.5 border border-white/10">
            <p className="text-xs text-zinc-300">Current Task:</p>
            <p className="text-sm font-semibold text-white">{activeChallenge}</p>
          </div>
        )}
      </div>
    </div>
  );
};
