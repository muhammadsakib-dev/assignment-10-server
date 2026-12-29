import type { Types } from "mongoose";

export type ProductStatus = "pending" | "approved" | "rejected" | "archived";
export type ProductSortOption =
  | "price_asc"
  | "price_desc"
  | "newest"
  | "best_selling";

export interface ICategory {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IProduct {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  categoryId: Types.ObjectId;
  sellerId: Types.ObjectId;
  shortDescription: string;
  fullDescription: string;
  thumbnail: string;
  previewImages: string[];
  fileStorageKey?: string;
  pendingFileStorageKey?: string;
  pendingFileType?: string;
  pendingFileSize?: string;
  fileType: string;
  fileSize: string;
  regularPrice: number;
  discountPrice?: number;
  tags: string[];
  status: ProductStatus;
  rejectionReason?: string;
  totalSales: number;
  averageRating: number;
  reviewCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProductFilterQuery {
  q?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  fileType?: string;
  sort: ProductSortOption;
  page: number;
  limit: number;
}

export interface CreateProductInput {
  name: string;
  categoryId: string;
  shortDescription: string;
  fullDescription: string;
  thumbnail: string;
  previewImages: string[];
  fileStorageKey: string;
  fileType: string;
  fileSize: string;
  regularPrice: number;
  discountPrice?: number;
  tags: string[];
}

export interface UpdateProductInput {
  name?: string;
  categoryId?: string;
  shortDescription?: string;
  fullDescription?: string;
  thumbnail?: string;
  previewImages?: string[];
  fileStorageKey?: string;
  fileType?: string;
  fileSize?: string;
  regularPrice?: number;
  discountPrice?: number | null;
  tags?: string[];
}
