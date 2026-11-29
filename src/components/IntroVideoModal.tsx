import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Film, ShieldCheck } from 'lucide-react';

interface IntroVideoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const IntroVideoModal: React.FC<IntroVideoModalProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[75] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/85 backdrop-blur-md"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl rounded-2xl sm:rounded-3xl overflow-hidden bg-stone-950 border-2 border-heritage-gold-400/80 shadow-2xl flex flex-col"
            role="dialog"
            aria-modal="true"
            aria-label="Video giới thiệu Không gian văn hóa Hồ Chí Minh"
          >
            {/* Header */}
            <header className="bg-gradient-to-r from-heritage-red-950 via-heritage-red-900 to-heritage-red-950 px-4 sm:px-6 py-3 text-white flex items-center justify-between border-b border-heritage-gold-400/40">
              <div className="flex items-center space-x-2.5 min-w-0">
                <div className="p-1.5 rounded-lg bg-heritage-gold-400/20 border border-heritage-gold-300/40 flex-shrink-0">
                  <Film className="w-4 h-4 text-heritage-gold-300" />
                </div>
                <div className="min-w-0">
                  <span className="font-serif font-bold text-xs sm:text-sm text-heritage-gold-300 block truncate">
                    VIDEO GIỚI THIỆU KHÔNG GIAN VĂN HÓA HỒ CHÍ MINH
                  </span>
                  <span className="text-[11px] text-white/80 block truncate">
                    Trường THCS Nguyễn Trung Trực • Phường Thới An, TP. Hồ Chí Minh
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 sm:p-2 rounded-lg bg-white/10 hover:bg-red-700 text-white transition"
                aria-label="Đóng video"
                title="Đóng (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            {/* Video Player */}
            <div className="relative w-full aspect-video bg-black flex items-center justify-center">
              <video
                src="/videos/gioi-thieu-khong-gian-van-hoa-hcm.mp4"
                controls
                autoPlay
                playsInline
                preload="metadata"
                className="w-full h-full object-contain"
              >
                Trình duyệt của bạn không hỗ trợ phát video trực tiếp.
              </video>
            </div>

            {/* Footer */}
            <footer className="px-4 sm:px-6 py-2.5 bg-stone-900 text-xs text-stone-300 flex items-center justify-between border-t border-heritage-gold-400/25">
              <span className="flex items-center space-x-1.5 text-heritage-gold-300 font-medium truncate">
                <ShieldCheck className="w-4 h-4 flex-shrink-0" />
                <span className="truncate">Tổng quan bảo tàng số, dòng thời gian, kho tư liệu 3D & hội thi trực tuyến</span>
              </span>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-lg bg-heritage-red-800 hover:bg-heritage-red-700 text-white font-bold transition flex-shrink-0 ml-2"
              >
                Đóng
              </button>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
