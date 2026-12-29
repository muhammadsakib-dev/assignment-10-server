export interface PaginationMeta {
  totalCount: number;
  currentPage: number;
  totalPages: number;
  pageSize: number;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  error?: unknown;
}

export interface PaginationParams {
  page: number;
  limit: number;
}
