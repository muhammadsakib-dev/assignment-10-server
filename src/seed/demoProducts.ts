import type { DemoSellerSeed } from "./demoUsers.js";

export interface DemoProductSeed {
  sellerKey: DemoSellerSeed["key"];
  categorySlug: string;
  name: string;
  slug: string;
  shortDescription: string;
  fullDescription: string;
  thumbnail: string;
  previewImages: string[];
  fileExt: ".zip" | ".fig" | ".pdf" | ".svg";
  fileType: "ZIP" | "FIG" | "PDF" | "SVG";
  mimeType: string;
  regularPrice: number;
  discountPrice?: number;
  tags: string[];
  salesCount: 1 | 2 | 3;
  daysAgoList: number[];
  reviews: Array<{ rating: 4 | 5; comment: string }>;
}

export const DEMO_PRODUCTS: readonly DemoProductSeed[] = [
  // Seller 1: Atelier UI Studio (5 products — sales: 3, 2, 1, 3, 2)
  {
    sellerKey: "seller1",
    categorySlug: "ui-kits",
    name: "Atlas Enterprise Figma Design System",
    slug: "demo-atlas-enterprise-figma-design-system",
    shortDescription:
      "Comprehensive token-based Figma design system with 600+ accessible SaaS components.",
    fullDescription:
      "Atlas Enterprise delivers semantic light and dark color variables, responsive auto-layout grids, data tables, form controls, and WCAG AA verified states built for product teams.",
    thumbnail:
      "https://images.unsplash.com/photo-1561070791-2526d30994b5?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1581291518633-83b4ebd1d83e?w=960&q=80",
    ],
    fileExt: ".fig",
    fileType: "FIG",
    mimeType: "application/octet-stream",
    regularPrice: 68,
    discountPrice: 49,
    tags: ["figma", "design-system", "saas", "ui-kit"],
    salesCount: 3,
    daysAgoList: [84, 42, 11],
    reviews: [
      {
        rating: 5,
        comment:
          "Incredibly clean variable tokens and auto-layout rules. Saved our design team weeks.",
      },
      {
        rating: 5,
        comment:
          "Dark mode parity and table variants worked out of the box without any manual tweaking.",
      },
      {
        rating: 4,
        comment:
          "Very well structured Figma library with crisp component documentation.",
      },
    ],
  },
  {
    sellerKey: "seller1",
    categorySlug: "ui-kits",
    name: "Pulse FinTech Analytics Dashboard UI",
    slug: "demo-pulse-fintech-analytics-dashboard-ui",
    shortDescription:
      "45 modular banking, billing, and revenue analytics screens crafted for desktop and tablet.",
    fullDescription:
      "Pulse FinTech includes portfolio charts, ledger tables, card management, invoice previews, and KYC onboarding flows organized into clean Figma pages.",
    thumbnail:
      "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=960&q=80",
    ],
    fileExt: ".fig",
    fileType: "FIG",
    mimeType: "application/octet-stream",
    regularPrice: 54,
    discountPrice: 39,
    tags: ["fintech", "dashboard", "analytics", "figma"],
    salesCount: 2,
    daysAgoList: [62, 19],
    reviews: [
      {
        rating: 5,
        comment:
          "Tabular numerals and chart spacing look genuinely institutional and sharp.",
      },
      {
        rating: 5,
        comment:
          "Used this directly for our fintech MVP pitch and client handoff.",
      },
    ],
  },
  {
    sellerKey: "seller1",
    categorySlug: "ui-kits",
    name: "Velo Mobile Commerce UI Kit",
    slug: "demo-velo-mobile-commerce-ui-kit",
    shortDescription:
      "38 iOS and Android storefront screens covering discovery, cart, checkout, and order tracking.",
    fullDescription:
      "Velo Mobile Commerce provides touch-friendly product cards, filter sheets, wishlist states, and one-tap checkout layouts ready for rapid prototyping.",
    thumbnail:
      "https://images.unsplash.com/photo-1512941937669-90a1b58e7e9c?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1555774698-0b77e0d5fac6?w=960&q=80",
    ],
    fileExt: ".fig",
    fileType: "FIG",
    mimeType: "application/octet-stream",
    regularPrice: 42,
    tags: ["mobile", "ecommerce", "ios", "ui-kit"],
    salesCount: 1,
    daysAgoList: [28],
    reviews: [
      {
        rating: 5,
        comment:
          "Great mobile hierarchy and thoughtful empty/loading screen variants.",
      },
    ],
  },
  {
    sellerKey: "seller1",
    categorySlug: "website-templates",
    name: "Lumen AI SaaS Landing Kit",
    slug: "demo-lumen-ai-saas-landing-kit",
    shortDescription:
      "Editorial marketing sections, pricing matrices, and interactive hero layouts for AI products.",
    fullDescription:
      "Built for developer tools and AI startups, Lumen includes 12 landing layouts, changelog pages, documentation frames, and responsive breakpoint specs.",
    thumbnail:
      "https://images.unsplash.com/photo-1545235617-9465d2a55698?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1507238691740-187a5b1d37b8?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 48,
    discountPrice: 36,
    tags: ["landing-page", "ai", "saas", "marketing"],
    salesCount: 3,
    daysAgoList: [75, 34, 6],
    reviews: [
      {
        rating: 5,
        comment:
          "Clean editorial typography without bloated gradients. Launched in one afternoon.",
      },
      {
        rating: 4,
        comment:
          "Pricing comparison table and hero section converted nicely for our beta.",
      },
      {
        rating: 5,
        comment:
          "Super consistent spacing scale across mobile and desktop breakpoints.",
      },
    ],
  },
  {
    sellerKey: "seller1",
    categorySlug: "ui-kits",
    name: "Forma Wireframe & User Flow Pack",
    slug: "demo-forma-wireframe-user-flow-pack",
    shortDescription:
      "220 low-fidelity wireframe blocks and connector arrows for fast discovery sprints.",
    fullDescription:
      "Accelerate product discovery workshops with reusable navigation bars, auth dialogs, kanban boards, and flow annotations engineered for crisp stakeholder reviews.",
    thumbnail:
      "https://images.unsplash.com/photo-1531403009284-440f080d1e12?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1507925921958-8a62f3d1a50d?w=960&q=80",
    ],
    fileExt: ".fig",
    fileType: "FIG",
    mimeType: "application/octet-stream",
    regularPrice: 29,
    tags: ["wireframe", "ux", "flows", "figma"],
    salesCount: 2,
    daysAgoList: [49, 14],
    reviews: [
      {
        rating: 5,
        comment: "Makes mapping complex multi-role user journeys effortless.",
      },
      {
        rating: 4,
        comment:
          "Clean minimal wireframe blocks that keep stakeholders focused on UX.",
      },
    ],
  },

  // Seller 2: Northstar Codeworks (5 products — sales: 3, 2, 1, 2, 3)
  {
    sellerKey: "seller2",
    categorySlug: "website-templates",
    name: "NextStore Multi-Vendor Storefront Template",
    slug: "demo-nextstore-multi-vendor-storefront",
    shortDescription:
      "Next.js App Router + Tailwind CSS v4 digital storefront with URL-synced search and cart.",
    fullDescription:
      "Strict TypeScript marketplace frontend featuring responsive product grids, faceted filtering, optimistic cart drawer, dark theme toggle, and accessible shadcn/ui components.",
    thumbnail:
      "https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1517694712202-14dd9538aa97?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 79,
    discountPrice: 59,
    tags: ["nextjs", "tailwind", "typescript", "ecommerce"],
    salesCount: 3,
    daysAgoList: [90, 45, 9],
    reviews: [
      {
        rating: 5,
        comment:
          "Zero TypeScript warnings and cleanly separated Server/Client components.",
      },
      {
        rating: 5,
        comment:
          "Saved at least 40 hours on URL-synced filters and accessible drawer UX.",
      },
      {
        rating: 5,
        comment:
          "Best structured Next.js template I have purchased—easy to customize.",
      },
    ],
  },
  {
    sellerKey: "seller2",
    categorySlug: "source-code",
    name: "Express 5 Modular REST API Boilerplate",
    slug: "demo-express5-modular-rest-api-boilerplate",
    shortDescription:
      "Hardened Node.js + Express 5 + Mongoose + Zod API starter with JWT RBAC and Pino logging.",
    fullDescription:
      "Production backend template featuring centralized Zod validation, asymmetric JWKS verification, rate limiting, structured Pino redaction, and graceful shutdown.",
    thumbnail:
      "https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 64,
    discountPrice: 48,
    tags: ["express", "nodejs", "mongodb", "zod", "rbac"],
    salesCount: 2,
    daysAgoList: [58, 17],
    reviews: [
      {
        rating: 5,
        comment:
          "Security headers, rate limiting, and Zod validation middleware are top-notch.",
      },
      {
        rating: 4,
        comment:
          "Clean modular folder architecture that plugged right into our MongoDB stack.",
      },
    ],
  },
  {
    sellerKey: "seller2",
    categorySlug: "website-templates",
    name: "DevFolio Minimal Agency Portfolio",
    slug: "demo-devfolio-minimal-agency-portfolio",
    shortDescription:
      "High-contrast studio & developer portfolio template with case studies and MDX blog support.",
    fullDescription:
      "Showcase engineering projects, client testimonials, and interactive case studies with smooth Framer Motion transitions and 98+ Lighthouse performance.",
    thumbnail:
      "https://images.unsplash.com/photo-1467232004584-a241de8bcf5d?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1522542550221-31fd19575a2d?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 34,
    tags: ["portfolio", "agency", "nextjs", "mdx"],
    salesCount: 1,
    daysAgoList: [24],
    reviews: [
      {
        rating: 5,
        comment:
          "Fast, minimal, and effortless to deploy on Vercel with custom domain.",
      },
    ],
  },
  {
    sellerKey: "seller2",
    categorySlug: "source-code",
    name: "Stripe + Local Gateway Billing Starter",
    slug: "demo-stripe-local-gateway-billing-starter",
    shortDescription:
      "Dual-gateway checkout verification kit with webhook signature checks and idempotent orders.",
    fullDescription:
      "Drop-in TypeScript billing module implementing server-side price recalculation, atomic order finalization, webhook verification, and audit-ready payment records.",
    thumbnail:
      "https://images.unsplash.com/photo-1563013544-824ae1b704d3?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 72,
    discountPrice: 55,
    tags: ["stripe", "payments", "webhooks", "typescript"],
    salesCount: 2,
    daysAgoList: [51, 13],
    reviews: [
      {
        rating: 5,
        comment:
          "Atomic idempotency and webhook signature verification saved us from subtle bugs.",
      },
      {
        rating: 5,
        comment:
          "Crystal clear code separation between Stripe and local gateway adapters.",
      },
    ],
  },
  {
    sellerKey: "seller2",
    categorySlug: "source-code",
    name: "React Query + Zustand Dashboard Kit",
    slug: "demo-react-query-zustand-dashboard-kit",
    shortDescription:
      "Role-aware admin & analytics shell with Recharts visualizations and paginated data tables.",
    fullDescription:
      "Cleanly separates client UI state in Zustand from server caching in TanStack Query, paired with responsive charts, filter bars, and detail drawers.",
    thumbnail:
      "https://images.unsplash.com/photo-1504868584819-f8e8b4b6d7e3?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 52,
    tags: ["react-query", "zustand", "recharts", "dashboard"],
    salesCount: 3,
    daysAgoList: [71, 31, 5],
    reviews: [
      {
        rating: 5,
        comment: "Exemplary state separation between TanStack Query and Zustand.",
      },
      {
        rating: 4,
        comment:
          "Responsive charts and skeleton loaders look great on both light and dark themes.",
      },
      {
        rating: 5,
        comment:
          "Plugged directly into our Express API with minimal refactoring.",
      },
    ],
  },

  // Seller 3: Kinetik Foundry (5 products — sales: 2, 3, 1, 2, 3)
  {
    sellerKey: "seller3",
    categorySlug: "icon-packs",
    name: "MonoGrid 1,200 Crisp SVG Icon Pack",
    slug: "demo-monogrid-1200-svg-icon-pack",
    shortDescription:
      "Pixel-snapped 24px vector icons in outline and duotone styles across 20 product categories.",
    fullDescription:
      "Every icon is aligned to a strict 24x24 grid with consistent 1.5px strokes, clean SVG markup, React JSX components, and Figma variants.",
    thumbnail:
      "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1558655146-9f40138edfeb?w=960&q=80",
    ],
    fileExt: ".svg",
    fileType: "SVG",
    mimeType: "image/svg+xml",
    regularPrice: 36,
    discountPrice: 24,
    tags: ["icons", "svg", "vector", "ui"],
    salesCount: 2,
    daysAgoList: [66, 21],
    reviews: [
      {
        rating: 5,
        comment:
          "Consistent optical weight across all 1,200 icons—looks super clean at 16px.",
      },
      {
        rating: 5,
        comment: "Zero messy SVG paths and easy to color with currentColor.",
      },
    ],
  },
  {
    sellerKey: "seller3",
    categorySlug: "illustrations",
    name: "Editorial SaaS Vector Illustrations",
    slug: "demo-editorial-saas-vector-illustrations",
    shortDescription:
      "60 customizable vector scenes for onboarding, empty states, payments, and error pages.",
    fullDescription:
      "Crafted with muted ink outlines and swappable accent palettes so every scene adapts effortlessly to your brand system in both light and dark UIs.",
    thumbnail:
      "https://images.unsplash.com/photo-1618005198919-d3d4b5a92ead?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=960&q=80",
    ],
    fileExt: ".zip",
    fileType: "ZIP",
    mimeType: "application/zip",
    regularPrice: 46,
    discountPrice: 32,
    tags: ["illustrations", "vector", "empty-states", "editorial"],
    salesCount: 3,
    daysAgoList: [80, 39, 8],
    reviews: [
      {
        rating: 5,
        comment: "Elevated our empty states and onboarding pages immediately.",
      },
      {
        rating: 5,
        comment: "Very easy to swap the accent color to match our brand.",
      },
      {
        rating: 4,
        comment: "Distinctive editorial feel—stands out from generic stock art.",
      },
    ],
  },
  {
    sellerKey: "seller3",
    categorySlug: "illustrations",
    name: "Isometric Cloud Architecture Scenes",
    slug: "demo-isometric-cloud-architecture-scenes",
    shortDescription:
      "32 scalable isometric server, API, security vault, and cloud pipeline vector diagrams.",
    fullDescription:
      "Designed for engineering blogs, pitch decks, and technical landing pages with layered vector groups and crisp geometric perspective.",
    thumbnail:
      "https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1518770660439-4636190af475?w=960&q=80",
    ],
    fileExt: ".svg",
    fileType: "SVG",
    mimeType: "image/svg+xml",
    regularPrice: 38,
    tags: ["isometric", "cloud", "architecture", "svg"],
    salesCount: 1,
    daysAgoList: [16],
    reviews: [
      {
        rating: 5,
        comment: "Sharp geometric diagrams that look awesome in our developer docs.",
      },
    ],
  },
  {
    sellerKey: "seller3",
    categorySlug: "ebooks",
    name: "Full-Stack TypeScript Security Handbook",
    slug: "demo-fullstack-typescript-security-handbook",
    shortDescription:
      "Practical 210-page PDF guide covering JWT/JWKS, RBAC, upload hardening, and payment safety.",
    fullDescription:
      "Step-by-step patterns and real-world threat checklists for Next.js and Express teams: asymmetric JWT verification, CSRF defense, private asset streaming, and safe validation.",
    thumbnail:
      "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1532012197267-da84d127e765?w=960&q=80",
    ],
    fileExt: ".pdf",
    fileType: "PDF",
    mimeType: "application/pdf",
    regularPrice: 28,
    discountPrice: 19,
    tags: ["ebook", "security", "typescript", "handbook"],
    salesCount: 2,
    daysAgoList: [54, 12],
    reviews: [
      {
        rating: 5,
        comment:
          "Actionable checklists with zero fluff—helped us harden our payment webhooks.",
      },
      {
        rating: 5,
        comment: "Clear diagrams of BFF JWT flows and RBAC enforcement patterns.",
      },
    ],
  },
  {
    sellerKey: "seller3",
    categorySlug: "ebooks",
    name: "Design Systems & Component Engineering Guide",
    slug: "demo-design-systems-component-guide",
    shortDescription:
      "180-page illustrated playbook on semantic tokens, accessibility, and modular UI architecture.",
    fullDescription:
      "Bridge design and frontend engineering with proven patterns for CSS variable tokens, keyboard navigation, responsive grids, and maintainable component APIs.",
    thumbnail:
      "https://images.unsplash.com/photo-1456513080510-7bf3a84b82f8?w=960&q=80",
    previewImages: [
      "https://images.unsplash.com/photo-1499750310107-5fef28a66643?w=960&q=80",
    ],
    fileExt: ".pdf",
    fileType: "PDF",
    mimeType: "application/pdf",
    regularPrice: 32,
    discountPrice: 24,
    tags: ["ebook", "design-systems", "accessibility", "frontend"],
    salesCount: 3,
    daysAgoList: [68, 29, 4],
    reviews: [
      {
        rating: 5,
        comment:
          "Finally a design-system guide that speaks both Figma and strict TypeScript.",
      },
      {
        rating: 4,
        comment:
          "Great chapters on accessible keyboard navigation and dark mode tokens.",
      },
      {
        rating: 5,
        comment:
          "Shared this with our whole frontend team—super practical reference.",
      },
    ],
  },
];
