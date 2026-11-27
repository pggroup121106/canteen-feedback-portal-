import React, { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Play, SkipForward } from 'lucide-react';
import { PG_LOGO_DATA_URI } from '../../lib/pgLogoData';

interface Props {
  onComplete: () => void;
}

export const StartScreen: React.FC<Props> = ({ onComplete }) => {
  const [isPlayingVideo, setIsPlayingVideo] = useState(false);
  const [videoSrc, setVideoSrc] = useState<string>(''); // empty until user clicks
  const videoRef = useRef<HTMLVideoElement>(null);

  // Play the video once src is set (triggered by handleStart)
  useEffect(() => {
    if (!videoSrc || !videoRef.current) return;
    videoRef.current.currentTime = 0;
    videoRef.current.muted = false;
    videoRef.current.play().catch((err) => {
      console.warn('Video play with sound fallback:', err);
      if (videoRef.current) {
        videoRef.current.muted = true;
        videoRef.current.play();
      }
    });
  }, [videoSrc]);

  const handleStart = () => {
    setIsPlayingVideo(true);
    setVideoSrc('/intro-animation-optimized.mp4'); // load only on click — saves bandwidth
  };

  const handleVideoEnded = () => {
    onComplete();
  };

  const handleSkip = () => {
    if (videoRef.current) {
      videoRef.current.pause();
    }
    onComplete();
  };

  return (
    <div className="fixed inset-0 z-50 bg-white flex flex-col items-center justify-center select-none overflow-hidden">
      {/* ═══ 1. Clean Minimalist Start Screen (Sample UI Layout) ═══ */}
      {!isPlayingVideo && (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="flex flex-col items-center justify-center p-6 text-center max-w-md w-full space-y-6"
        >
          {/* Official PG Logo */}
          <div className="flex items-center justify-center">
            <img
              src={PG_LOGO_DATA_URI}
              alt="PG Logo"
              className="h-20 sm:h-24 md:h-28 w-auto object-contain drop-shadow-sm"
              loading="eager"
            />
          </div>

          {/* Title: PG CANTEEN PORTAL */}
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-[#0284c7] tracking-wider uppercase font-sans">
              PG CANTEEN PORTAL
            </h1>
            <p className="text-xs sm:text-sm font-bold text-slate-400 uppercase tracking-widest">
              PG Electroplast Ltd
            </p>
          </div>

          <div className="flex flex-col items-center gap-3 w-full pt-2">
            {/* Start App Button (Starts Video Animation with Built-in Sound) */}
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.96 }}
              onClick={handleStart}
              className="px-8 sm:px-10 py-3 sm:py-3.5 bg-[#0284c7] hover:bg-[#0369a1] text-white rounded-full font-black text-sm sm:text-base tracking-wide shadow-lg shadow-sky-500/30 transition-all cursor-pointer flex items-center gap-2"
            >
              <Play className="w-4 h-4 fill-white" />
              <span>Start App</span>
            </motion.button>

            {/* Skip Intro Button below Start App Button */}
            <button
              onClick={handleSkip}
              className="text-xs sm:text-sm font-semibold text-slate-400 hover:text-[#0284c7] transition-all cursor-pointer flex items-center gap-1.5 py-1 px-3 rounded-lg hover:bg-slate-50"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Skip Intro Video</span>
            </button>
          </div>
        </motion.div>
      )}

      {/* ═══ 2. Fullscreen Video Animation (Edge-to-edge seamless playback with Skip Button) ═══ */}
      <div className={`fixed inset-0 z-50 bg-white flex items-center justify-center transition-opacity duration-300 ${
        isPlayingVideo ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
      }`}>
        {/* Floating Skip Button during video playback */}
        {isPlayingVideo && (
          <button
            onClick={handleSkip}
            className="absolute top-5 right-5 sm:top-8 sm:right-8 z-60 px-4 py-2 rounded-full bg-slate-900/70 hover:bg-slate-900/90 backdrop-blur-md text-white font-bold text-xs sm:text-sm tracking-wide flex items-center gap-2 shadow-xl transition-all cursor-pointer border border-white/20 hover:scale-105"
          >
            <span>Skip</span>
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        )}

        <video
          ref={videoRef}
          src={videoSrc}
          preload="none"
          playsInline
          onEnded={handleVideoEnded}
          className="w-full h-full object-cover"
        />
      </div>
    </div>
  );
};
