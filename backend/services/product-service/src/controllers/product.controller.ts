import { Request, Response, NextFunction } from 'express';
import { ProductService } from '../services/product.service.js';
import {
  createProductSchema,
  updateProductSchema,
  updateProductStatusSchema
} from '../validators/product.validator.js';

export class ProductController {
  // ── Public Handlers ──────────────────────────────────────────────────────
  static async getProducts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawPage = typeof req.query.page === 'string' ? parseInt(req.query.page, 10) : 1;
      const rawLimit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 20;
      const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
      const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 20;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const minPrice = typeof req.query.minPrice === 'string' && !Number.isNaN(parseFloat(req.query.minPrice))
        ? parseFloat(req.query.minPrice)
        : undefined;
      const maxPrice = typeof req.query.maxPrice === 'string' && !Number.isNaN(parseFloat(req.query.maxPrice))
        ? parseFloat(req.query.maxPrice)
        : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const sort = typeof req.query.sort === 'string' ? req.query.sort : undefined;
      // Public listing must only expose ACTIVE products
      const status = 'ACTIVE';

      const result = await ProductService.getProducts({
        page,
        limit,
        category,
        minPrice,
        maxPrice,
        search,
        sort,
        status
      });

      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async getProductById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const product = await ProductService.getProductById(id);
      res.json({ success: true, data: product });
    } catch (error) {
      next(error);
    }
  }

  static async getProductsByCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
      const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100);
      const result = await ProductService.getProductsByCategory(id, page, limit);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  // ── Vendor Handlers ──────────────────────────────────────────────────────
  static async createProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const vendorId = req.user!.id;
      const validatedData = createProductSchema.parse(req.body);
      const product = await ProductService.createProduct(vendorId, validatedData as any);
      res.status(201).json({ success: true, data: product });
    } catch (error) {
      next(error);
    }
  }

  static async updateProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const vendorId = req.user!.id;
      const userRole = req.user!.role;
      const validatedData = updateProductSchema.parse(req.body);
      const updatedProduct = await ProductService.updateProduct(id, vendorId, userRole, validatedData as any);
      res.json({ success: true, data: updatedProduct });
    } catch (error) {
      next(error);
    }
  }

  static async deleteProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const vendorId = req.user!.id;
      const userRole = req.user!.role;
      const result = await ProductService.deleteProduct(id, vendorId, userRole);
      res.json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  }

  static async updateProductStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const vendorId = req.user!.id;
      const userRole = req.user!.role;
      const { status } = updateProductStatusSchema.parse(req.body);
      const updatedProduct = await ProductService.updateProductStatus(id, vendorId, userRole, status);
      res.json({ success: true, data: updatedProduct });
    } catch (error) {
      next(error);
    }
  }

  // ── Admin Approval Handlers ──────────────────────────────────────────────
  static async getPendingProducts(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 20;
      const result = await ProductService.getPendingProducts(page, limit);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async approveProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const approvedProduct = await ProductService.approveProduct(id);
      res.json({ success: true, message: 'Product approved successfully', data: approvedProduct });
    } catch (error) {
      next(error);
    }
  }

  static async rejectProduct(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id as string;
      const rejectedProduct = await ProductService.rejectProduct(id);
      res.json({ success: true, message: 'Product rejected', data: rejectedProduct });
    } catch (error) {
      next(error);
    }
  }
}
