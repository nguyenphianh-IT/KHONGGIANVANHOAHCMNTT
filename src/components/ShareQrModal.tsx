import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import QRCode from 'qrcode';
import { X, Copy, Check, Download, QrCode, BookOpen, FileText } from 'lucide-react';
import { ResourceItem } from '../types';

interface ShareQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: ResourceItem;
  defaultFlipbookMode?: boolean;
}

export const ShareQrModal: React.FC<ShareQrModalProps> = ({
  isOpen,
  onClose,
  item,
  defaultFlipbookMode = false,
}) => {
  const hasFlipbook = Boolean(item.pdfAttachment?.url);
  const [openMode, setOpenMode] = useState<'article' | 'flipbook'>(
    defaultFlipbookMode && hasFlipbook ? 'flipbook' : 'article'
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    setOpenMode(defaultFlipbookMode && hasFlipbook ? 'flipbook' : 'article');
  }, [defaultFlipbookMode, hasFlipbook, item.id]);

  const shareUrl = React.useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : 'https://khonggianvanhoahcmntt.vercel.app';
    const params = new URLSearchParams();
    params.set('tu-lieu', item.id);
    if (openMode === 'flipbook' && hasFlipbook) {
      params.set('che-do', 'sach-3d');
    }
    return `${origin}/?${params.toString()}#resources`;
  }, [item.id, openMode, hasFlipbook]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    QRCode.toDataURL(shareUrl, {
      width: 560,
      margin: 2,
      color: {
        dark: '#4A080B',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'H',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((err) => {
        console.error('[QRCode Error]', err);
      });
    return () => {
      active = false;
    };
  }, [isOpen, shareUrl]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  };

  // Tải thẻ QR trưng bày chất lượng cao (PNG) để in dán tại thư viện / bảng tin nhà trường
  const handleDownloadPlacardPng = async () => {
    if (!qrDataUrl) return;
    const canvas = document.createElement('canvas');
    const W = 900;
    const H = 1160;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background ivory
    ctx.fillStyle = '#FDFBF7';
    ctx.fillRect(0, 0, W, H);

    // Outer Gold Border
    ctx.strokeStyle = '#D4AF37';
    ctx.lineWidth = 8;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // Header Red Banner
    ctx.fillStyle = '#750D13';
    ctx.fillRect(28, 28, W - 56, 175);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#FDE68A';
    ctx.font = 'bold 24px "Be Vietnam Pro", sans-serif';
    ctx.fillText('TRƯỜNG THCS NGUYỄN TRUNG TRỰC • PHƯỜNG THỚI AN', W / 2, 92);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 38px "Merriweather", Georgia, serif';
    ctx.fillText('KHÔNG GIAN VĂN HÓA HỒ CHÍ MINH', W / 2, 152);

    // Category Pill text
    ctx.fillStyle = '#8B151B';
    ctx.font = 'bold 24px "Be Vietnam Pro", sans-serif';
    const modeLabel =
      openMode === 'flipbook' && hasFlipbook
        ? `${item.categoryLabel.toUpperCase()} • SÁCH LẬT TRANG 3D`
        : item.categoryLabel.toUpperCase();
    ctx.fillText(modeLabel, W / 2, 260);

    // QR Code Frame
    const qrImg = new Image();
    qrImg.src = qrDataUrl;
    await new Promise<void>((resolve) => {
      qrImg.onload = () => resolve();
      qrImg.onerror = () => resolve();
    });

    const qrSize = 500;
    const qrX = (W - qrSize) / 2;
    const qrY = 295;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
    ctx.strokeStyle = '#D4AF37';
    ctx.lineWidth = 4;
    ctx.strokeRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
    ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);

    // Wrapped Title below QR
    ctx.fillStyle = '#1A1D20';
    ctx.font = 'bold 32px "Merriweather", Georgia, serif';
    const words = item.title.split(/\s+/);
    const lines: string[] = [];
    let currentLine = '';
    const maxLineWidth = W - 140;
    for (const w of words) {
      const test = currentLine ? `${currentLine} ${w}` : w;
      if (ctx.measureText(test).width <= maxLineWidth) {
        currentLine = test;
      } else {
        if (currentLine) lines.push(currentLine);
        currentLine = w;
      }
    }
    if (currentLine) lines.push(currentLine);

    const displayLines = lines.slice(0, 3);
    if (lines.length > 3) {
      displayLines[2] = `${displayLines[2]}...`;
    }

    let textY = 875;
    for (const line of displayLines) {
      ctx.fillText(line, W / 2, textY);
      textY += 44;
    }

    // Footer instruction
    ctx.fillStyle = '#8B151B';
    ctx.font = 'bold 23px "Be Vietnam Pro", sans-serif';
    ctx.fillText('📱 Quét mã QR bằng Camera hoặc Zalo để xem tư liệu trực tuyến', W / 2, 1065);

    ctx.fillStyle = '#6B7280';
    ctx.font = '20px "Be Vietnam Pro", sans-serif';
    ctx.fillText('364 Đường Lê Thị Riêng, Phường Thới An, TP. Hồ Chí Minh', W / 2, 1105);

    const link = document.createElement('a');
    const safeSlug = item.title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    link.download = `qr-tu-lieu-${safeSlug || 'hcm'}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm select-text"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.94, y: 10 }}
          transition={{ type: 'spring', stiffness: 380, damping: 28 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-heritage-ivory-50 rounded-3xl max-w-md w-full border-2 border-heritage-gold-400 shadow-2xl overflow-hidden text-heritage-ink-900"
          role="dialog"
          aria-modal="true"
          aria-label="Chia sẻ liên kết và mã QR tư liệu"
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-heritage-red-900 via-heritage-red-800 to-heritage-red-900 px-5 py-3.5 text-white flex items-center justify-between border-b border-heritage-gold-400/40">
            <div className="flex items-center space-x-2.5">
              <div className="p-1.5 rounded-lg bg-heritage-gold-400/20 border border-heritage-gold-300/40">
                <QrCode className="w-4 h-4 text-heritage-gold-300" />
              </div>
              <div>
                <h3 className="font-serif font-bold text-sm sm:text-base text-white">
                  Mã QR & Liên Kết Tư Liệu
                </h3>
                <span className="text-[11px] text-heritage-gold-200 block">
                  Kết nối Không gian thực & Không gian số
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition"
              aria-label="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 sm:p-6 space-y-4 text-center">
            {/* Toggle mode if PDF flipbook exists */}
            {hasFlipbook && (
              <div className="flex items-center p-1 bg-heritage-ivory-200 rounded-xl border border-heritage-gold-300/60 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setOpenMode('article')}
                  className={`flex-1 py-1.5 px-2 rounded-lg flex items-center justify-center space-x-1 transition ${
                    openMode === 'article'
                      ? 'bg-heritage-red-800 text-white shadow-xs'
                      : 'text-heritage-ink-700 hover:text-heritage-red-800'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Mở chi tiết bài</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpenMode('flipbook')}
                  className={`flex-1 py-1.5 px-2 rounded-lg flex items-center justify-center space-x-1 transition ${
                    openMode === 'flipbook'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-heritage-ink-700 hover:text-emerald-800'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Mở thẳng Sách 3D</span>
                </button>
              </div>
            )}

            {/* QR Preview */}
            <div className="mx-auto w-52 h-52 sm:w-56 sm:h-56 p-3 bg-white rounded-2xl border-2 border-heritage-gold-400 shadow-md flex items-center justify-center">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`Mã QR: ${item.title}`}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="w-8 h-8 rounded-full border-2 border-heritage-red-700 border-t-transparent animate-spin" />
              )}
            </div>

            <div>
              <p className="font-serif font-bold text-sm sm:text-base text-heritage-ink-900 line-clamp-2 leading-snug">
                {item.title}
              </p>
              <p className="text-xs text-heritage-ink-600 mt-1">
                Quét mã bằng Camera hoặc Zalo để mở trực tiếp tư liệu này trên điện thoại.
              </p>
            </div>

            {/* Direct Link Copy */}
            <div className="flex items-center gap-1.5 bg-white border border-heritage-ivory-300 rounded-xl p-1.5">
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.target.select()}
                className="flex-1 min-w-0 text-xs text-heritage-ink-700 bg-transparent px-2 outline-none font-mono truncate"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-3 py-1.5 rounded-lg bg-heritage-ivory-200 hover:bg-heritage-gold-200 text-heritage-ink-900 text-xs font-bold flex items-center space-x-1 transition flex-shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span className="text-emerald-800">Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-heritage-red-800" />
                    <span>Sao chép</span>
                  </>
                )}
              </button>
            </div>

            {/* Download Printable QR Placard */}
            <button
              type="button"
              onClick={handleDownloadPlacardPng}
              className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-heritage-red-800 to-heritage-red-900 hover:from-heritage-red-700 hover:to-heritage-red-800 text-white text-xs sm:text-sm font-bold shadow-md flex items-center justify-center space-x-2 transition active:scale-[0.99]"
            >
              <Download className="w-4 h-4 text-heritage-gold-300" />
              <span>Tải Thẻ QR Trưng Bày (PNG in bảng tin)</span>
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
