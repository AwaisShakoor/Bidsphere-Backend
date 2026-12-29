import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { CreateItemsDto } from "./create-items.dto";
import {
  createItem,
  deletItem,
  getItem,
  getItems,
  getPublicItemById,
  getPublicItems,
  updateItem,
} from "./items.service";
import { handleItemError } from "./items.errors";
import { UpdateItemsDto } from "./update-items.dto";

export async function createItemController(req: Request, res: Response) {
  try {
    const sellerId = req.user!.userId;
    const auctionId = req.params.auctionId;
    const data = req.body as CreateItemsDto;
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];

    const item = await createItem(auctionId as string, sellerId, data, files);
    return res.status(201).json({
      message: "Item created successfully",
      item,
    });
  } catch (error) {
    return handleItemError(error, res);
  }
}

export async function getItemsController(req: Request, res: Response) {
  try {
    const auctionId = req.params.auctionId;
    const items = await getItems(auctionId as string);
    return res.status(200).json({
      message: "Items retrieved successfully",
      items,
    });
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
}

export async function getItemController(req: Request, res: Response) {
  try {
    const itemId = req.params.itemId;
    const item = await getItem(itemId as string);
    return res.status(200).json({
      message: "Item retrieved successfully",
      item,
    });
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
}

export async function updateItemController(req: Request, res: Response) {
  try {
    const itemId = req.params.itemId;
    const data = req.body as UpdateItemsDto;
    const files = req.files as Express.Multer.File[];

    const item = await updateItem(itemId as string, data, files);
    return res.status(200).json({
      message: "Item updated successfully",
      item,
    });
  } catch (error) {
    return handleItemError(error, res);
  }
}

export async function deleteItemController(req: Request, res: Response) {
  try {
    const itemId = req.params.itemId;
    const item = await deletItem(itemId as string);
    return res.status(200).json({
      message: "Item deleted successfully",
      item,
    });
  } catch (error) {
    return handleItemError(error, res);
  }
}

export async function getPublicItemsController(req: Request, res: Response) {
  try {
    const items = await getPublicItems();
    return res.status(200).json({
      message: "Items retrieved successfully",
      items,
    });
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
}

export async function getPublicItemByIdController(req: Request, res: Response) {
  try {
    const itemId = req.params.itemId;

    let userId: string | undefined;
    const token = req.cookies?.accessToken;
    const secret = process.env.JWT_SECRET;

    if (token && secret) {
      try {
        const payload = jwt.verify(token, secret) as { userId: string };
        userId = payload.userId;
      } catch {
        userId = undefined;
      }
    }

    const item = await getPublicItemById(itemId as string, {
      userId,
      ip: req.ip,
    });
    return res.status(200).json({
      message: "Item retrieved successfully",
      item,
    });
  } catch (error) {
    console.error("getPublicItemById failed:", error);
    const message =
      error instanceof Error ? error.message : "Internal server error";
    if (message === "Item not found") {
      return res.status(404).json({ message });
    }
    return res.status(500).json({ message: "Internal server error" });
  }
}
