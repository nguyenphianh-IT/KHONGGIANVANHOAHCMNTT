import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ResourceItem } from '../types';
import {
  X, Calendar, User, Tag, BookOpen, FileDown, Loader2, QrCode,
  Sparkles, CheckCircle2, ShieldCheck, Quote, Eye
} from 'lucide-react';
import { exportElementToPdf } from '../lib/pdfExport';
import { ShareQrModal } from './ShareQrModal';
import { ContentRenderer } from './cms/ContentRenderer';
import { AudioPlayer } from './AudioPlayer';
import { BookFlipbookModal } from './BookFlipbookModal';
import {
  recordArticleView,
  getViewCount,
  EVENT_VIEWS_CHANGED,
  MIN_ENGAGEMENT_DWELL_MS
} from '../lib/viewsStore';
import { resolveArticleQuote } from '../data/quotesData';

interface ResourceModalProps {
  item: ResourceItem | null;
  onClose: () => void;
}

export const ResourceModal: React.FC<ResourceModalProps> = ({ item, onClose }) => {
  const [fontSize, setFontSize] = useState<'normal' | 'large'>('normal');
  const [currentViews, setCurrentViews] = useState<number>(() => item ? getViewCount(item.id) : 0);
  const [isFlipbookOpen, setIsFlipbookOpen] = useState(false);
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!item?.id) return;
    setCurrentViews(getViewCount(item.id));

    const handleViewsChanged = () => {
      setCurrentViews(getViewCount(item.id));
    };
    window.addEventListener(EVENT_VIEWS_CHANGED, handleViewsChanged);

    // KIỂM SOÁT ĐỌC THỰC TẾ & CHỐNG VIEW ẢO:
    // Độc giả phải lưu lại đọc bài ít nhất 3 giây mới được ghi nhận 1 lượt đọc hợp lệ.
    // Nếu độc giả bấm nhầm hoặc tắt ngay dưới 3 giây, clearTimeout sẽ hủy ghi nhận.
    const dwellTimer = setTimeout(async () => {
      const res = await recordArticleView(item.id);
      if (res.success) {
        setCurrentViews(res.newCount);
      }
    }, MIN_ENGAGEMENT_DWELL_MS);

    return () => {
      clearTimeout(dwellTimer);
      window.removeEventListener(EVENT_VIEWS_CHANGED, handleViewsChanged);
    };
  }, [item?.id]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isFlipbookOpen && !isQrModalOpen) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, isFlipbookOpen, isQrModalOpen]);

  if (!item) return null;

  const handleExportPdf = async () => {
    if (!exportRef.current || isExportingPdf) return;
    setIsExportingPdf(true);
    try {
      await exportElementToPdf({
        element: exportRef.current,
        filename: item.title,
        orientation: 'portrait',
      });
    } catch (err) {
      console.error('[Export PDF Error]', err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Estimate reading time
  const wordCount = (item.fullContent || item.description || '').trim().split(/\s+/).length;
  const readingTime = Math.max(1, Math.ceil(wordCount / 180));
  const activeQuote = item.quote || resolveArticleQuote(item.quoteId, undefined, 1);

  return (
    <>
    <AnimatePresence>
    <motion.div
      key={item.id}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 bg-heritage-ink-950/85 backdrop-blur-md select-text"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 12 }}
        transition={{ type: 'spring', stiffness: 380, damping: 30 }}
        className="bg-heritage-ivory-50 rounded-3xl max-w-5xl xl:max-w-6xl w-full shadow-2xl border-2 border-heritage-gold-400/80 max-h-[95vh] flex flex-col overflow-hidden text-heritage-ink-900"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        {/* ========================================================================= */}
        {/* 1. TOP STICKY UTILITY BAR                                                 */}
        {/* ========================================================================= */}
        <header className="bg-gradient-to-r from-heritage-red-900 via-heritage-red-800 to-heritage-red-900 px-4 sm:px-6 py-3 text-white flex items-center justify-between border-b border-heritage-gold-400/40 flex-shrink-0 z-20 shadow-md">
          {/* School Brand & Breadcrumb */}
          <div className="flex items-center space-x-2.5 min-w-0">
            <img
              src="/images/logo-bieu-tuong.png"
              alt="Logo"
              className="w-8 h-8 rounded-full border border-heritage-gold-300 shadow-sm flex-shrink-0 object-contain"
            />
            <div className="min-w-0">
              <span className="font-serif font-bold text-xs sm:text-sm text-heritage-gold-300 block truncate">
                KHÔNG GIAN VĂN HÓA HỒ CHÍ MINH
              </span>
              <span className="text-[10px] text-white/80 block truncate">
                Trường THCS Nguyễn Trung Trực • Phường Thới An
              </span>
            </div>
          </div>

          {/* Reading Controls (Font Size, Print, Close) */}
          <div className="flex items-center space-x-1.5 sm:space-x-3 flex-shrink-0">
            {/* Font size toggle */}
            <div className="flex items-center bg-black/25 rounded-lg p-0.5 border border-heritage-gold-400/30 text-xs">
              <button
                onClick={() => setFontSize('normal')}
                className={`px-2 py-1 rounded text-[11px] font-bold transition ${
                  fontSize === 'normal'
                    ? 'bg-heritage-gold-400 text-heritage-red-950'
                    : 'text-white/80 hover:text-white'
                }`}
                title="Cỡ chữ tiêu chuẩn"
              >
                A
              </button>
              <button
                onClick={() => setFontSize('large')}
                className={`px-2 py-1 rounded text-[11px] font-bold transition ${
                  fontSize === 'large'
                    ? 'bg-heritage-gold-400 text-heritage-red-950'
                    : 'text-white/80 hover:text-white'
                }`}
                title="Cỡ chữ lớn dễ đọc"
              >
                A+
              </button>
            </div>

            {/* Share & QR Code Button */}
            <button
              type="button"
              onClick={() => setIsQrModalOpen(true)}
              className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-lg transition"
              title="Mã QR & Sao chép liên kết tư liệu"
            >
              <QrCode className="w-4 h-4 text-heritage-gold-300" />
            </button>

            {/* Export PDF Button */}
            <button
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-lg transition disabled:opacity-50"
              title="Xuất tệp PDF"
            >
              {isExportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            </button>

            <div className="h-4 w-px bg-white/20" />

            {/* Close Button */}
            <button
              onClick={onClose}
              className="p-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg transition flex items-center space-x-1"
              aria-label="Đóng cửa sổ"
              title="Đóng (phím Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* ========================================================================= */}
        {/* 2. SCROLLABLE EDITORIAL ARTICLE BODY                                      */}
        {/* ========================================================================= */}
        <div className="flex-grow overflow-y-auto">
          <div ref={exportRef} className="bg-heritage-ivory-50">
          {/* HERO COVER IMAGE (Kích thước khung chuẩn đồng nhất cho mọi bài viết, tự co giãn vừa khít cả ảnh nhỏ lẫn ảnh lớn mà không cắt xén) */}
          {item.thumbnail && (
            <div className="relative w-full h-[295px] sm:h-[410px] md:h-[470px] bg-heritage-ink-950 overflow-hidden flex items-center justify-center px-4 sm:px-8 pt-5 pb-16 sm:pt-6 sm:pb-16">
              {/* Nền mờ nghệ thuật cùng tông màu ảnh giúp hài hòa cho cả ảnh dọc, ảnh vuông và ảnh ngang */}
              <img
                src={item.thumbnail}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 brightness-75 pointer-events-none select-none"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = '/images/ho-chi-minh-tp-hcm.png';
                }}
              />
              <div className="absolute inset-0 bg-gradient-to-b from-heritage-ink-950/40 via-heritage-ink-950/20 to-heritage-ivory-50 pointer-events-none" />

              {/* Khung ảnh cố định chiều cao đồng nhất (210px mobile / 320px tablet / 380px desktop) */}
              <div className="relative z-10 w-full max-w-4xl h-[210px] sm:h-[320px] md:h-[380px] flex items-center justify-center">
                <img
                  src={item.thumbnail}
                  alt={item.title}
                  className="h-full w-auto max-w-full object-contain rounded-xl drop-shadow-[0_14px_30px_rgba(0,0,0,0.55)] transition-transform duration-500 hover:scale-[1.01]"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/images/ho-chi-minh-tp-hcm.png';
                  }}
                />
              </div>

              {/* Floating Badges cleanly positioned below image frame */}
              <div className="absolute bottom-3 left-4 sm:left-10 right-4 z-20 flex flex-wrap items-center gap-2">
                <span className="px-3.5 py-1.5 bg-heritage-red-700 text-white font-bold text-xs sm:text-sm rounded-full shadow-md backdrop-blur-sm">
                  {item.categoryLabel}
                </span>
                <span className="px-3.5 py-1.5 bg-heritage-gold-400 text-heritage-red-950 font-black text-xs sm:text-sm rounded-full shadow-md backdrop-blur-sm border border-heritage-gold-300">
                  {item.badgeText}
                </span>
                <span className="px-3.5 py-1.5 bg-black/70 text-white text-xs sm:text-sm rounded-full backdrop-blur-sm font-sans font-medium flex items-center space-x-1 border border-white/10" title="Thời gian đọc ước tính">
                  <Sparkles className="w-3.5 h-3.5 text-heritage-gold-300" />
                  <span>~{readingTime} phút đọc</span>
                </span>
                <span className="px-3.5 py-1.5 bg-black/70 text-white text-xs sm:text-sm rounded-full backdrop-blur-sm font-sans font-medium flex items-center space-x-1.5 border border-white/10" title="Số lượt đọc thực tế đã được kiểm duyệt chống view ảo">
                  <Eye className="w-3.5 h-3.5 text-heritage-gold-300" />
                  <span>{currentViews.toLocaleString('vi-VN')} lượt đọc</span>
                </span>
              </div>
            </div>
          )}

          {/* ARTICLE CONTENT CANVAS */}
          <article className="max-w-4xl mx-auto px-6 sm:px-12 md:px-14 py-7 sm:py-9 space-y-7">
            {/* If no cover image, display badges here */}
            {!item.thumbnail && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1 bg-heritage-red-700 text-white font-bold text-xs rounded-full">
                  {item.categoryLabel}
                </span>
                <span className="px-3 py-1 bg-heritage-gold-100 text-heritage-red-900 font-bold text-xs rounded-full border border-heritage-gold-400">
                  {item.badgeText}
                </span>
                <span className="text-xs text-heritage-ink-500 font-sans flex items-center space-x-1.5">
                  <span>~{readingTime} phút đọc</span>
                  <span>•</span>
                  <span className="inline-flex items-center text-heritage-gold-700 font-bold" title="Số lượt đọc thực tế">
                    <Eye className="w-3.5 h-3.5 mr-1" />
                    {currentViews.toLocaleString('vi-VN')} lượt đọc
                  </span>
                </span>
              </div>
            )}

            {/* Main Headline */}
            <div>
              <h1
                id="modal-title"
                className="font-serif font-black text-2xl sm:text-3xl md:text-4xl text-heritage-red-950 leading-tight tracking-tight"
              >
                {item.title}
              </h1>

              {/* Author & Publication Metadata Bar */}
              <div className="mt-4 pt-4 border-t border-heritage-gold-300/40 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-heritage-ink-600">
                <div className="flex items-center space-x-2">
                  <div className="w-8 h-8 rounded-full bg-heritage-red-100 border border-heritage-red-200 text-heritage-red-800 flex items-center justify-center font-bold text-xs">
                    <User className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="text-heritage-ink-500 text-[11px] block font-sans">Người đăng:</span>
                    <strong className="text-heritage-ink-900 font-serif">{item.authorOrSource}</strong>
                  </div>
                </div>

                <div className="flex items-center space-x-4 text-xs font-sans">
                  <div className="flex items-center space-x-1.5 text-heritage-ink-600">
                    <Calendar className="w-4 h-4 text-heritage-gold-600 flex-shrink-0" />
                    <span>{item.dateOrEra}</span>
                  </div>
                  <div
                    className="inline-flex items-center justify-center text-emerald-700 bg-emerald-50 p-1.5 rounded-full border border-emerald-200"
                    title="Đã thẩm định nội dung chính thống"
                    aria-label="Đã thẩm định nội dung chính thống"
                  >
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                </div>
              </div>
            </div>

            {/* Sapo / Summary Lead Highlight */}
            {item.description && (
              <div className="p-4 sm:p-5 bg-gradient-to-r from-heritage-gold-100/70 via-heritage-ivory-100 to-heritage-gold-50/50 rounded-2xl border-l-4 border-heritage-gold-500 shadow-sm">
                <p className="font-serif italic text-base sm:text-lg text-heritage-red-950 leading-relaxed font-medium">
                  {item.description}
                </p>
              </div>
            )}

            {/* HISTORICAL AUDIO PLAYER CARD (If category is audio) */}
            {item.category === 'audio' && (
              <div className="my-6">
                <AudioPlayer
                  title={item.title}
                  source={item.authorOrSource}
                  dateOrEra={item.dateOrEra}
                  duration={item.audioDuration || '03:30'}
                  audioUrl={item.audioUrl}
                />
              </div>
            )}

            {/* NÚT MỞ BỘ ĐỌC SÁCH LẬT TRANG 3D (Nếu có đính kèm file PDF) */}
            {item.pdfAttachment && (
              <div className="my-6 p-4 sm:p-5 bg-gradient-to-r from-emerald-900 via-emerald-800 to-emerald-950 rounded-2xl text-white shadow-xl border-2 border-emerald-400/40 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center space-x-3.5">
                  <div className="w-12 h-12 rounded-xl bg-heritage-gold-400 text-heritage-red-950 flex items-center justify-center flex-shrink-0 shadow-md">
                    <BookOpen className="w-6 h-6" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider bg-heritage-gold-400 text-heritage-red-950 px-2 py-0.5 rounded-full">
                        Ấn phẩm PDF số hóa
                      </span>
                      <span className="text-xs text-emerald-200">
                        {item.pdfAttachment.totalPages} trang • {(item.pdfAttachment.fileSize / (1024 * 1024)).toFixed(1)} MB
                      </span>
                    </div>
                    <h4 className="font-serif font-bold text-base sm:text-lg text-white mt-0.5">
                      Trải nghiệm Đọc sách Lật trang 3D (Interactive Flipbook)
                    </h4>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsFlipbookOpen(true)}
                  className="w-full sm:w-auto px-5 py-2.5 bg-gradient-to-r from-heritage-gold-400 to-heritage-gold-500 hover:from-heritage-gold-300 hover:to-heritage-gold-400 text-heritage-red-950 font-bold text-sm rounded-xl shadow-lg hover:shadow-xl transition-all flex items-center justify-center space-x-2 flex-shrink-0 active:scale-95 cursor-pointer"
                >
                  <span>📖 Mở Sách Lật Trang</span>
                  <span>→</span>
                </button>
              </div>
            )}

            {/* MAIN ARTICLE BODY (ContentRenderer) */}
            <div className="pt-2">
              <ContentRenderer
                content={item.fullContent || item.description}
                fontSize={fontSize}
                mediaAssets={item.mediaAssets}
              />
            </div>

            {/* Quote of President Ho Chi Minh (Linh hoạt theo danh ngôn được chọn) */}
            <div className="my-8 p-6 sm:p-7 bg-gradient-to-br from-heritage-red-900 via-heritage-red-850 to-heritage-red-950 text-white rounded-3xl shadow-xl border border-heritage-gold-400/50 relative overflow-hidden">
              <div className="absolute -right-4 -bottom-4 w-36 h-36 opacity-10 pointer-events-none">
                <Quote className="w-full h-full text-heritage-gold-300" />
              </div>
              <div className="relative z-10 space-y-3">
                <div className="inline-flex items-center space-x-1.5 px-3 py-1 bg-black/30 rounded-full border border-heritage-gold-400/30 text-[11px] font-sans text-heritage-gold-300 font-semibold">
                  <span>✨ {activeQuote.category || 'Tư tưởng & Đạo đức Bác Hồ'}</span>
                  {activeQuote.year && <span>• Năm {activeQuote.year}</span>}
                </div>

                <p className="font-serif italic text-base sm:text-lg md:text-xl text-heritage-gold-100 leading-relaxed">
                  "{activeQuote.quote}"
                </p>

                <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs font-sans">
                  <span className="text-white/75 italic text-[11px] sm:text-xs">
                    {activeQuote.context ? `Xuất xứ: ${activeQuote.context}` : ''}
                  </span>
                  <span className="text-right font-bold text-heritage-gold-400 uppercase tracking-wider text-xs ml-auto">
                    — Chủ tịch Hồ Chí Minh
                  </span>
                </div>

                {activeQuote.lesson && (
                  <div className="p-3 bg-black/25 rounded-xl border border-heritage-gold-400/20 text-xs text-heritage-gold-200/90 leading-relaxed">
                    💡 <strong className="text-heritage-gold-300">Ý nghĩa giáo dục học đường:</strong> {activeQuote.lesson}
                  </div>
                )}
              </div>
            </div>

            {/* Educational Pledge & School Seal */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-heritage-gold-300/70 shadow-sm flex items-start space-x-3.5">
              <div className="p-2 bg-heritage-red-50 text-heritage-red-700 rounded-xl flex-shrink-0 mt-0.5">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="space-y-1 text-xs text-heritage-ink-700 leading-relaxed">
                <p className="font-bold text-heritage-red-900 font-serif text-sm">
                  Tư liệu Giáo dục Lịch sử & Đạo đức Học đường
                </p>
                <p>
                  Tư liệu số hóa chính thức phục vụ công tác giảng dạy, nghiên cứu và bồi dưỡng lý tưởng cách mạng cho cán bộ, giáo viên và học sinh <strong>Trường THCS Nguyễn Trung Trực (Phường Thới An, Thành phố Hồ Chí Minh)</strong>.
                </p>
              </div>
            </div>

            {/* Tags Row */}
            {item.tags && item.tags.length > 0 && (
              <div className="pt-2 flex flex-wrap items-center gap-2">
                <Tag className="w-4 h-4 text-heritage-gold-700 mr-1" />
                {item.tags.map((t, idx) => (
                  <span
                    key={idx}
                    className="px-3 py-1 bg-heritage-ivory-200 hover:bg-heritage-gold-100 text-heritage-ink-800 text-xs font-medium rounded-full border border-heritage-gold-300/40 transition"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </article>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* 3. FOOTER ACTIONS                                                         */}
        {/* ========================================================================= */}
        <footer className="bg-heritage-ivory-100 px-6 py-4 border-t border-heritage-gold-300/50 flex items-center justify-between flex-shrink-0 text-xs z-10">
          <div
            className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600"
            title="Đã thẩm định nội dung chính thống"
            aria-label="Đã thẩm định nội dung chính thống"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3 ml-auto">
            <button
              type="button"
              onClick={() => setIsQrModalOpen(true)}
              className="px-3.5 py-2 bg-heritage-gold-50 hover:bg-heritage-gold-100 text-heritage-red-900 border border-heritage-gold-400 rounded-xl text-xs font-bold shadow-sm transition flex items-center space-x-1.5"
              title="Tạo mã QR in bảng trưng bày hoặc sao chép link tư liệu"
            >
              <QrCode className="w-3.5 h-3.5 text-heritage-red-800" />
              <span>Mã QR</span>
            </button>

            <button
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="px-4 py-2 bg-white hover:bg-heritage-ivory-200 text-heritage-ink-800 border border-heritage-gold-300 rounded-xl text-xs font-semibold shadow-sm transition flex items-center space-x-1.5 disabled:opacity-60"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 text-heritage-red-700 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5 text-heritage-red-700" />
              )}
              <span>{isExportingPdf ? 'Đang xuất PDF...' : 'Xuất PDF'}</span>
            </button>

            <button
              onClick={onClose}
              className="px-6 py-2 bg-heritage-red-700 hover:bg-heritage-red-800 text-white rounded-xl text-xs font-bold shadow-md transition"
            >
              Đóng lại
            </button>
          </div>
        </footer>
      </motion.div>
    </motion.div>
    </AnimatePresence>

    {/* Trình đọc Sách Lật Trang 3D (Nằm ngoài lớp backdrop để bấm chuyển trang không bao giờ bị văng) */}
    {item.pdfAttachment && (
      <BookFlipbookModal
        isOpen={isFlipbookOpen}
        onClose={() => setIsFlipbookOpen(false)}
        item={item}
      />
    )}

    <ShareQrModal
      isOpen={isQrModalOpen}
      onClose={() => setIsQrModalOpen(false)}
      item={item}
    />
    </>
  );
};

export default ResourceModal;
