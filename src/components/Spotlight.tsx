import React, { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  Clock, TrendingUp, BookOpen, ChevronRight,
  ArrowRight, Eye, Star, ShieldCheck, Calendar, Award,
  Users, Landmark
} from 'lucide-react';
import { ResourceItem } from '../types';
import { resourcesData, MOCK_EXCLUDED_RESOURCE_IDS } from '../data/resourcesData';
import {
  getPublishedArticles,
  EVENT_ARTICLES_CHANGED,
  ArticleData,
  normalizeCategoryToHomepage,
  getCategoryLabel,
  fetchArticlesFromSupabase,
  resolveMediaUrl,
  getFeaturedHeroArticleId,
  EVENT_FEATURED_HERO_CHANGED
} from '../lib/cmsStore';
import {
  getAllViewCounts,
  EVENT_VIEWS_CHANGED,
  fetchCloudViewCounts
} from '../lib/viewsStore';
import { ResourceModal } from './ResourceModal';
import { BookFlipbookModal } from './BookFlipbookModal';
import { AnimatedCounter } from './AnimatedCounter';
import { resolveArticleQuote } from '../data/quotesData';
import { formatActivityDate } from './Activities';

const mapArticleToResource = (art: ArticleData): ResourceItem => {
  const normCat = normalizeCategoryToHomepage(art.category);
  const label = getCategoryLabel(art.category);

  return {
    id: art.id || `art-${art.slug}`,
    title: art.title,
    category: normCat,
    categoryLabel: label,
    description: art.summary,
    fullContent: `${art.content}${art.references ? `\n\n---\n**Nguồn trích dẫn & Tham khảo:** ${art.references}` : ''}`,
    authorOrSource: art.author_name || 'Trường THCS Nguyễn Trung Trực',
    dateOrEra: formatActivityDate(art.updated_at || art.created_at),
    thumbnail: resolveMediaUrl(art.featured_image, art.media_assets) || (normCat === 'video' ? '/images/timeline-ngoi-sao.png' : '/images/ho-chi-minh-tp-hcm.png'),
    audioUrl: art.audio_url || undefined,
    audioDuration: art.audio_duration || undefined,
    pdfAttachment: art.pdf_attachment || undefined,
    badgeText: art.topic ? `⭐ ${art.topic}` : '⭐ Đã duyệt 4 Mắt (CMS)',
    isMockData: false,
    tags: [normCat, '4-eyes-approved', 'chinh-thuc', art.topic || '', art.category],
    mediaAssets: art.media_assets,
    quoteId: art.quote_id,
    quote: resolveArticleQuote(art.quote_id, art.custom_quote, 1),
    isFeaturedHero: Boolean(art.is_featured_hero),
  };
};

export const Spotlight: React.FC = () => {
  const [mobileTab, setMobileTab] = useState<'featured' | 'latest' | 'most_read'>('featured');
  const [activeModalItem, setActiveModalItem] = useState<ResourceItem | null>(null);
  const [activeFlipbookItem, setActiveFlipbookItem] = useState<ResourceItem | null>(null);
  const [allResources, setAllResources] = useState<ResourceItem[]>([]);
  const [viewsMap, setViewsMap] = useState<Record<string, number>>(() => getAllViewCounts());
  const [featuredHeroId, setFeaturedHeroId] = useState<string | null>(() => getFeaturedHeroArticleId());

  // Tải dữ liệu kết hợp thời gian thực từ CMS Store và kho tư liệu
  useEffect(() => {
    const loadResources = () => {
      const cmsPublished = getPublishedArticles();
      const mappedCms = cmsPublished.map(mapArticleToResource);
      // Kết hợp bài từ CMS (ưu tiên hiển thị) và kho dữ liệu nền tảng, loại trừ bài mẫu
      const combined = [...mappedCms, ...resourcesData].filter(
        (r) => !MOCK_EXCLUDED_RESOURCE_IDS.has(r.id) && !r.id.startsWith('audio-')
      );
      // Khử trùng lặp theo id hoặc title
      const uniqueMap = new Map<string, ResourceItem>();
      combined.forEach((item) => {
        if (!uniqueMap.has(item.id)) {
          uniqueMap.set(item.id, item);
        }
      });
      setAllResources(Array.from(uniqueMap.values()));
      setFeaturedHeroId(getFeaturedHeroArticleId());
    };

    const handleViewsUpdate = () => {
      setViewsMap(getAllViewCounts());
    };

    const handleHeroChanged = () => {
      setFeaturedHeroId(getFeaturedHeroArticleId());
      loadResources();
    };

    loadResources();
    handleViewsUpdate();

    // Tự động kéo các bài viết mới nhất đã xuất bản từ Cloud Database về Spotlight
    fetchArticlesFromSupabase()
      .then(() => {
        loadResources();
      })
      .catch(() => {});

    // Đồng bộ số lượt đọc từ Supabase Cloud
    fetchCloudViewCounts().then((cloudCounts) => {
      if (cloudCounts && Object.keys(cloudCounts).length > 0) {
        setViewsMap(cloudCounts);
      }
    });

    window.addEventListener(EVENT_ARTICLES_CHANGED, loadResources);
    window.addEventListener(EVENT_VIEWS_CHANGED, handleViewsUpdate);
    window.addEventListener(EVENT_FEATURED_HERO_CHANGED, handleHeroChanged);
    window.addEventListener('storage', loadResources);
    window.addEventListener('storage', handleViewsUpdate);
    window.addEventListener('storage', handleHeroChanged);

    return () => {
      window.removeEventListener(EVENT_ARTICLES_CHANGED, loadResources);
      window.removeEventListener(EVENT_VIEWS_CHANGED, handleViewsUpdate);
      window.removeEventListener(EVENT_FEATURED_HERO_CHANGED, handleHeroChanged);
      window.removeEventListener('storage', loadResources);
      window.removeEventListener('storage', handleViewsUpdate);
      window.removeEventListener('storage', handleHeroChanged);
    };
  }, []);

  // 1. TƯ LIỆU TIÊU ĐIỂM (Featured Story & 2 Sub-features)
  // Ưu tiên bài được Admin ghim trong CMS -> bài có cờ isFeaturedHero -> bài trường Nguyễn Trung Trực
  const featuredHero = useMemo(() => {
    if (allResources.length === 0) return null;

    // 1.1. Ưu tiên tuyệt đối: Bài viết được Admin chỉ định ghim làm Tiêu Điểm Chủ Đạo
    if (featuredHeroId) {
      const adminTarget = allResources.find(
        (r) =>
          r.id === featuredHeroId ||
          r.id === `art-${featuredHeroId}` ||
          r.id.replace(/^art-/, '') === featuredHeroId.replace(/^art-/, '')
      );
      if (adminTarget) return adminTarget;
    }

    // 1.2. Ưu tiên bài có cờ isFeaturedHero
    const markedHero = allResources.find((r) => r.isFeaturedHero);
    if (markedHero) return markedHero;

    // 1.3. Dự phòng mặc định: bài về Không gian văn hóa THCS Nguyễn Trung Trực hoặc bài đầu tiên
    return (
      allResources.find((r) => r.id === 'art-004' || r.title.includes('Nguyễn Trung Trực')) ||
      allResources[0]
    );
  }, [allResources, featuredHeroId]);

  const subFeatured = useMemo(() => {
    if (!featuredHero) return [];
    return allResources
      .filter((r) => r.id !== featuredHero.id)
      .slice(0, 2);
  }, [allResources, featuredHero]);

  // 2. TƯ LIỆU MỚI NHẤT (Latest Articles - tự động ưu tiên bài viết CMS mới xuất bản và sắp xếp theo mốc thời gian)
  const latestResources = useMemo(() => {
    const sorted = [...allResources].sort((a, b) => {
      const timeA = a.dateOrEra ? new Date(a.dateOrEra).getTime() : 0;
      const timeB = b.dateOrEra ? new Date(b.dateOrEra).getTime() : 0;
      if (!isNaN(timeA) && !isNaN(timeB) && timeA !== timeB && timeA > 0 && timeB > 0) {
        return timeB - timeA;
      }
      // Ưu tiên hiển thị bài viết CMS mới (art- hoặc uuid) trước các dữ liệu tĩnh
      const isCmsA = a.id.startsWith('art-') || a.id.includes('-');
      const isCmsB = b.id.startsWith('art-') || b.id.includes('-');
      if (isCmsA && !isCmsB) return -1;
      if (!isCmsA && isCmsB) return 1;
      return 0;
    });
    return sorted.slice(0, 5);
  }, [allResources]);

  // 3. TƯ LIỆU ĐỌC NHIỀU NHẤT (Top 3 tác phẩm theo số lượt đọc THỰC TẾ, không view ảo)
  const mostReadResources = useMemo(() => {
    // Sắp xếp các tác phẩm theo số lượt đọc thực tế từ cao xuống thấp
    const sorted = [...allResources].sort((a, b) => {
      const viewsA = viewsMap[a.id] || 0;
      const viewsB = viewsMap[b.id] || 0;
      if (viewsB !== viewsA) return viewsB - viewsA;

      // Tiêu chí phụ khi lượt đọc bằng nhau (ví dụ mới khởi tạo): Giữ thứ tự ưu tiên di sản
      const orderPriority = ['art-003', 'art-002'];
      const idxA = orderPriority.indexOf(a.id);
      const idxB = orderPriority.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return 0;
    });

    return sorted.slice(0, 3).map((item, index) => ({
      ...item,
      viewCount: viewsMap[item.id] || 0,
      rank: index + 1,
    }));
  }, [allResources, viewsMap]);

  const scrollToResources = () => {
    const el = document.getElementById('resources');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <section id="spotlight" className="py-8 sm:py-10 md:py-12 bg-heritage-ivory-100 border-b border-heritage-gold-200/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* ========================================================================= */}
        {/* SỨ MỆNH GIÁO DỤC CỦA NHÀ TRƯỜNG (Khung đỏ di sản theo chuẩn thiết kế)     */}
        {/* ========================================================================= */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 'some' }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
          className="mb-6 sm:mb-8 bg-gradient-to-r from-heritage-red-800 to-heritage-red-900 rounded-2xl sm:rounded-3xl p-6 sm:p-8 text-white shadow-heritage relative overflow-hidden border-2 border-heritage-gold-400/50"
        >
          <div className="relative z-10 max-w-4xl">
            <span className="text-xs font-bold uppercase tracking-wider text-heritage-gold-300 block mb-2 font-sans">
              Sứ mệnh giáo dục của nhà trường
            </span>
            <h2 className="font-serif text-xl sm:text-3xl font-bold leading-snug text-white">
              "Học tập và làm theo Bác từ những việc nhỏ nhất mỗi ngày"
            </h2>
            <p className="mt-3 text-sm sm:text-base text-heritage-ivory-100/90 leading-relaxed font-sans">
              Không gian văn hóa số không chỉ dừng lại ở các bài giảng lý thuyết mà còn là nơi các em học sinh
              tìm thấy động lực phấn đấu, tự giác rèn luyện nề nếp, bảo vệ môi trường, yêu thương bạn bè và bồi
              đắp ước mơ xây dựng quê hương Thới An, Thành phố Hồ Chí Minh ngày càng giàu đẹp, văn minh.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-6 text-xs sm:text-sm text-heritage-gold-200">
              <div className="flex items-center space-x-2">
                <Users className="w-4 h-4 text-heritage-gold-400 flex-shrink-0" />
                <span>Toàn thể cán bộ, giáo viên, nhân viên & học sinh</span>
              </div>
              <div className="flex items-center space-x-2">
                <Landmark className="w-4 h-4 text-heritage-gold-400 flex-shrink-0" />
                <span>Đồng hành cùng nhân dân Phường Thới An</span>
              </div>
            </div>
          </div>
        </motion.div>

        {/* ========================================================================= */}
        {/* MOBILE SEGMENT PILL CONTROL (Thu gọn chiều dài cuộn trang trên điện thoại) */}
        {/* ========================================================================= */}
        <div className="lg:hidden flex items-center justify-between gap-1 p-1 bg-heritage-ivory-200/90 rounded-2xl mb-6 border border-heritage-gold-300/60 shadow-inner select-none">
          {[
            { id: 'featured' as const, label: `⭐ Tiêu điểm (${subFeatured.length + 1})` },
            { id: 'latest' as const, label: `🆕 Mới nhất (${latestResources.length})` },
            { id: 'most_read' as const, label: '📈 Đọc nhiều' },
          ].map((tab) => {
            const isActive = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setMobileTab(tab.id)}
                className={`relative flex-1 min-h-[38px] py-2 px-1.5 rounded-xl text-[11.5px] sm:text-xs font-bold transition-colors text-center whitespace-nowrap flex items-center justify-center ${
                  isActive
                    ? 'text-white'
                    : 'text-heritage-ink-700 hover:text-heritage-red-800'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="activeSpotlightMobileTab"
                    className="absolute inset-0 bg-heritage-red-800 rounded-xl shadow-sm ring-1 ring-heritage-gold-400 z-0"
                    transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* ========================================================================= */}
        {/* MAIN BENTO / NEWSPAPER SHOWCASE GRID                                      */}
        {/* ========================================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start lg:items-stretch">
          {/* ----------------------------------------------------------------------- */}
          {/* LEFT COLUMN: TƯ LIỆU TIÊU ĐIỂM (Cột 7 / 12)                             */}
          {/* ----------------------------------------------------------------------- */}
          <div className={`lg:col-span-7 flex flex-col gap-6 ${mobileTab !== 'featured' ? 'hidden lg:flex' : ''}`}>
            {/* GRAND FEATURE HERO CARD */}
            {featuredHero && (
              <div
                onClick={() => setActiveModalItem(featuredHero)}
                className="group cursor-pointer bg-white rounded-2xl sm:rounded-3xl overflow-hidden border-2 border-heritage-gold-300/80 hover:border-heritage-gold-500 shadow-heritage hover:shadow-heritage-hover hover:-translate-y-1 transition-all duration-300 flex flex-col"
              >
                {/* Hero Image with portrait-safe framing */}
                <div className="relative h-72 sm:h-80 lg:h-[22rem] w-full overflow-hidden bg-heritage-ink-950">
                  <img
                    src={featuredHero.thumbnail}
                    alt={featuredHero.title}
                    className="w-full h-full object-cover object-[50%_20%] group-hover:scale-105 transition-transform duration-700"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />

                  {/* Badges on Hero Image */}
                  <div className="absolute top-4 left-4 flex flex-wrap gap-2">
                    <span className="relative overflow-hidden px-3 py-1 bg-gradient-to-r from-heritage-red-800 to-heritage-red-900 text-heritage-gold-300 font-serif font-black text-xs rounded-full border border-heritage-gold-400/80 shadow-md flex items-center space-x-1.5">
                      <motion.span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-heritage-gold-200/45 to-transparent skew-x-[-20deg]"
                        initial={{ x: '-140%' }}
                        animate={{ x: '340%' }}
                        transition={{
                          repeat: Infinity,
                          repeatDelay: 4.5,
                          duration: 1.4,
                          ease: 'easeInOut',
                        }}
                      />
                      <Star className="relative z-10 w-3.5 h-3.5 fill-heritage-gold-400" />
                      <span className="relative z-10">TIÊU ĐIỂM CHỦ ĐẠO</span>
                    </span>
                    <span className="px-3 py-1 bg-black/60 backdrop-blur-md text-white text-xs font-semibold rounded-full border border-white/20">
                      {featuredHero.categoryLabel}
                    </span>
                    {featuredHero.pdfAttachment && (
                      <span className="px-3 py-1 bg-emerald-950/90 backdrop-blur-md text-emerald-200 text-xs font-mono font-bold rounded-full border border-emerald-400/50 shadow flex items-center space-x-1">
                        <BookOpen className="w-3.5 h-3.5 text-emerald-300" />
                        <span>{featuredHero.pdfAttachment.totalPages} trang PDF</span>
                      </span>
                    )}
                  </div>

                  {/* Meta bottom inside photo */}
                  <div className="absolute bottom-4 left-4 right-4 text-white">
                    <div className="flex items-center space-x-3 text-xs text-heritage-gold-300 font-medium mb-1.5">
                      <span className="flex items-center space-x-1">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{featuredHero.dateOrEra}</span>
                      </span>
                      <span>•</span>
                      <span className="truncate max-w-[200px]">{featuredHero.authorOrSource}</span>
                    </div>
                    <h3 className="font-serif text-xl sm:text-2xl lg:text-3xl font-black leading-snug drop-shadow-md text-white group-hover:text-heritage-gold-200 transition-colors">
                      {featuredHero.title}
                    </h3>
                  </div>
                </div>

                {/* Card Excerpt & CTA button */}
                <div className="p-5 sm:p-6 flex flex-col justify-between flex-1 bg-gradient-to-b from-white to-heritage-ivory-50/50">
                  <p className="text-sm sm:text-base text-heritage-ink-800 font-serif leading-relaxed line-clamp-3 mb-4">
                    {featuredHero.description}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-4 border-t border-heritage-gold-200/60 flex-wrap">
                    <span
                      className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-heritage-gold-50 border border-heritage-gold-300/80 text-heritage-gold-700 shadow-xs"
                      title="Đã thẩm định nội dung chính thống"
                      aria-label="Đã thẩm định nội dung chính thống"
                    >
                      <ShieldCheck className="w-4 h-4 text-heritage-gold-600" />
                    </span>

                    {featuredHero.pdfAttachment ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveFlipbookItem(featuredHero);
                        }}
                        className="px-4 sm:px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-2 shadow-sm hover:shadow-md transition-all"
                      >
                        <BookOpen className="w-4 h-4" />
                        <span>Đọc sách lật trang</span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveModalItem(featuredHero);
                        }}
                        className="px-4 sm:px-5 py-2.5 bg-gradient-to-r from-heritage-red-800 to-heritage-red-900 hover:from-heritage-red-700 hover:to-heritage-red-800 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center space-x-2 shadow-sm hover:shadow-md transition-all group-hover:bg-heritage-red-900"
                      >
                        <span>Đọc toàn văn tư liệu</span>
                        <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 2 SUB-FEATURED CARDS IN A COMPACT ROW */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 flex-1">
              {subFeatured.map((subItem) => (
                <div
                  key={subItem.id}
                  onClick={() => setActiveModalItem(subItem)}
                  className="group cursor-pointer bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border-2 border-heritage-gold-300/80 hover:border-heritage-gold-500 shadow-heritage hover:shadow-heritage-hover hover:-translate-y-1 transition-all duration-300 flex flex-col justify-between"
                >
                  <div>
                    <div className="relative h-44 sm:h-48 w-full rounded-xl overflow-hidden mb-3.5 bg-black/5 border border-heritage-gold-200/60 shadow-inner">
                      <img
                        src={subItem.thumbnail}
                        alt={subItem.title}
                        className="w-full h-full object-cover object-[50%_20%] group-hover:scale-105 transition-transform duration-500"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-1.5 mb-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-heritage-red-800 text-white shadow-xs">
                          {subItem.categoryLabel}
                        </span>
                        {subItem.pdfAttachment && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 flex items-center space-x-1">
                            <BookOpen className="w-3 h-3 text-emerald-600" />
                            <span>{subItem.pdfAttachment.totalPages} trang</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center space-x-1 text-[11px] text-heritage-ink-500 font-medium">
                        <Calendar className="w-3.5 h-3.5 text-heritage-red-700" />
                        <span>{subItem.dateOrEra}</span>
                      </div>
                    </div>
                    <h4 className="font-serif font-bold text-sm sm:text-base text-heritage-ink-900 group-hover:text-heritage-red-800 transition-colors line-clamp-2 leading-snug">
                      {subItem.title}
                    </h4>
                    <p className="mt-2 text-xs text-heritage-ink-700 font-serif line-clamp-2 leading-relaxed">
                      {subItem.description}
                    </p>
                  </div>

                  <div className="mt-4 pt-3 border-t border-heritage-gold-200/60 flex items-center justify-between text-xs gap-2">
                    <span className="text-[11px] text-heritage-gold-600 font-semibold truncate max-w-[130px]">
                      {subItem.authorOrSource}
                    </span>
                    {subItem.pdfAttachment ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveFlipbookItem(subItem);
                        }}
                        className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-[11px] font-bold flex items-center space-x-1 shadow-xs transition-all flex-shrink-0"
                      >
                        <span>📖 Đọc lật trang</span>
                        <span>→</span>
                      </button>
                    ) : (
                      <span className="text-heritage-red-800 font-bold flex items-center space-x-1 group-hover:translate-x-1 transition-all">
                        <span>Xem</span>
                        <ChevronRight className="w-3.5 h-3.5 text-heritage-red-800" />
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ----------------------------------------------------------------------- */}
          {/* RIGHT COLUMN: TƯ LIỆU MỚI & TƯ LIỆU ĐỌC NHIỀU (Cột 5 / 12)             */}
          {/* ----------------------------------------------------------------------- */}
          <div className={`lg:col-span-5 flex flex-col gap-6 ${mobileTab === 'featured' ? 'hidden lg:flex' : ''}`}>
            {/* 1. TƯ LIỆU MỚI CẬP NHẬT */}
            <div className={`bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 border-2 border-heritage-gold-300/80 hover:border-heritage-gold-500 shadow-heritage hover:shadow-heritage-hover hover:-translate-y-1 transition-all duration-300 flex flex-col justify-between flex-1 ${mobileTab === 'most_read' ? 'hidden lg:flex' : ''}`}>
              <div>
                <div className="flex items-center justify-between pb-3.5 mb-3.5 border-b border-heritage-gold-200/60">
                  <div className="flex items-center space-x-2.5">
                    <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-heritage-red-100 to-heritage-red-200 text-heritage-red-900 flex items-center justify-center border border-heritage-red-300/60 shadow-xs">
                      <Clock className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-serif font-bold text-sm sm:text-base text-heritage-red-950 uppercase tracking-wide">
                        Tư Liệu Mới Cập Nhật
                      </h3>
                      <span className="text-[11px] text-heritage-ink-500 block">Được cập nhật tự động từ ban biên tập</span>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 text-xs font-bold rounded-full bg-gradient-to-r from-heritage-red-50 to-amber-50 text-heritage-red-800 border border-heritage-gold-300/80 shadow-xs flex items-center space-x-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-heritage-red-600 animate-pulse" />
                    <span>Mới</span>
                  </span>
                </div>

                {/* Items List (5 Items - Cân đối chiều cao hai cột) */}
                <div className="divide-y divide-heritage-gold-100/70">
                  {latestResources.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => (item.pdfAttachment ? setActiveFlipbookItem(item) : setActiveModalItem(item))}
                      className="group cursor-pointer py-2.5 first:pt-0 last:pb-0 flex items-start space-x-3.5 p-2 rounded-xl hover:bg-gradient-to-r hover:from-heritage-gold-50/70 hover:to-transparent border border-transparent hover:border-heritage-gold-200/60 transition-all duration-200"
                    >
                      <div className="relative w-24 sm:w-28 aspect-video rounded-xl overflow-hidden flex-shrink-0 border border-heritage-gold-200/80 shadow-xs group-hover:scale-105 group-hover:border-heritage-gold-400 transition-all duration-300">
                        <img
                          src={item.thumbnail}
                          alt={item.title}
                          className="w-full h-full object-cover object-[50%_20%]"
                        />
                        {item.pdfAttachment && (
                          <span className="absolute bottom-0.5 right-0.5 px-1 py-0.2 bg-emerald-800/95 text-emerald-100 text-[9px] font-bold rounded shadow">
                            PDF
                          </span>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center space-x-2 text-[11px] text-heritage-ink-500 mb-0.5 flex-wrap">
                          <span className="text-heritage-red-800 font-bold">{item.categoryLabel}</span>
                          {item.pdfAttachment && (
                            <span className="px-1.5 py-0.2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded text-[10px] font-bold">
                              📖 Đọc lật trang ({item.pdfAttachment.totalPages} tr)
                            </span>
                          )}
                        </div>
                        <h4 className="font-serif font-bold text-xs sm:text-sm text-heritage-ink-900 group-hover:text-heritage-red-800 transition-colors line-clamp-2 leading-snug">
                          {item.title}
                        </h4>
                        <p className="mt-0.5 text-[11px] text-heritage-ink-600 line-clamp-1 font-serif">
                          {item.description}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 2. TƯ LIỆU ĐỌC NHIỀU NHẤT (RANKED TOP 3 PODIUM) */}
            <div className={`bg-gradient-to-b from-white via-white to-heritage-gold-50/40 rounded-2xl sm:rounded-3xl p-5 sm:p-6 border-2 border-heritage-gold-300/80 hover:border-heritage-gold-500 shadow-heritage hover:shadow-heritage-hover hover:-translate-y-1 transition-all duration-300 ${mobileTab === 'latest' ? 'hidden lg:block' : ''}`}>
              <div className="flex items-center justify-between pb-3.5 mb-3.5 border-b border-heritage-gold-200/60">
                <div className="flex items-center space-x-2.5">
                  <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-heritage-gold-100 to-heritage-gold-200 text-heritage-red-900 flex items-center justify-center border border-heritage-gold-300/70 shadow-xs">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-serif font-bold text-sm sm:text-base text-heritage-red-950 uppercase tracking-wide">
                      Tư Liệu Đọc Nhiều Nhất
                    </h3>
                    <span className="text-[11px] text-heritage-ink-500 block">Xếp hạng theo lượt quan tâm học tập</span>
                  </div>
                </div>
                <Award className="w-4 h-4 text-heritage-gold-600" />
              </div>

              {/* Ranked Top 3 Items */}
              <div className="space-y-2.5">
                {mostReadResources.map((item) => {
                  const isTop1 = item.rank === 1;
                  const isTop2 = item.rank === 2;
                  const isTop3 = item.rank === 3;

                  return (
                    <div
                      key={item.id}
                      onClick={() => (item.pdfAttachment ? setActiveFlipbookItem(item) : setActiveModalItem(item))}
                      className="group cursor-pointer p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-heritage-gold-200/80 bg-white hover:bg-heritage-gold-50/50 hover:border-heritage-gold-400 shadow-xs hover:shadow-sm hover:translate-x-0.5 transition-all duration-200 flex items-center space-x-3"
                    >
                      {/* Rank Medal Number */}
                      <div
                        className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center font-black font-serif text-xs sm:text-sm flex-shrink-0 shadow-xs ${
                          isTop1
                            ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-white ring-2 ring-amber-300/40'
                            : isTop2
                            ? 'bg-gradient-to-br from-slate-400 to-slate-600 text-white ring-2 ring-slate-300/40'
                            : isTop3
                            ? 'bg-gradient-to-br from-amber-700 to-amber-900 text-white ring-2 ring-amber-600/40'
                            : 'bg-heritage-ivory-200 text-heritage-ink-700'
                        }`}
                      >
                        #{item.rank}
                      </div>

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <h4 className="font-serif font-bold text-xs sm:text-sm text-heritage-ink-900 group-hover:text-heritage-red-800 transition-colors line-clamp-1 leading-snug">
                          {item.title}
                        </h4>
                        <div className="flex items-center space-x-2 text-[10px] text-heritage-ink-500 mt-0.5">
                          <span className="flex items-center space-x-1 text-heritage-gold-700 font-semibold" title="Lượt đọc thực tế">
                            <Eye className="w-3 h-3 text-heritage-gold-600" />
                            <span><AnimatedCounter value={item.viewCount} /> lượt đọc</span>
                          </span>
                          <span>•</span>
                          <span className="truncate">{item.pdfAttachment ? `📖 Sách PDF (${item.pdfAttachment.totalPages} tr)` : item.categoryLabel}</span>
                        </div>
                      </div>

                      <ChevronRight className="w-3.5 h-3.5 text-heritage-ink-400 group-hover:text-heritage-red-800 group-hover:translate-x-1 transition-all flex-shrink-0" />
                    </div>
                  );
                })}
              </div>

              {/* Callout Button: Jump to All Resources */}
              <button
                onClick={scrollToResources}
                className="w-full mt-3.5 py-2.5 px-4 bg-gradient-to-r from-white via-heritage-gold-50/50 to-white hover:from-heritage-gold-100 hover:to-heritage-gold-200 text-heritage-red-950 border border-heritage-gold-300/90 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center space-x-2 shadow-xs hover:shadow transition-all group"
              >
                <BookOpen className="w-4 h-4 text-heritage-gold-600 group-hover:scale-110 transition-transform" />
                <span>Xem toàn bộ Kho tư liệu ({allResources.length} tài liệu)</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Resource Detail Modal (Mở đọc toàn văn, phóng to chữ, in ấn PDF chuẩn mực) */}
      <ResourceModal
        item={activeModalItem}
        onClose={() => setActiveModalItem(null)}
      />

      {/* Direct Interactive 3D Flipbook Reader cho tài liệu PDF trên Tiêu điểm */}
      {activeFlipbookItem && (
        <BookFlipbookModal
          isOpen={!!activeFlipbookItem}
          onClose={() => setActiveFlipbookItem(null)}
          item={activeFlipbookItem}
        />
      )}
    </section>
  );
};
