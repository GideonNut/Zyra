"use client";

import { Panel } from "./workspace";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Package, TrendingUp, TrendingDown } from "@/design-system/icons";

interface InventoryItem {
  id: string;
  name: string;
  quantity: number;
  minStock?: number;
  price?: number;
  category?: string;
}

interface InventoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inventory: {
    items?: InventoryItem[];
  };
}

export function InventoryDialog({
  open,
  onOpenChange,
  inventory,
}: InventoryDialogProps) {
  const items = inventory?.items || [];
  const totalStock = items.reduce(
    (total, item) => total + (item.quantity || 0),
    0,
  );
  const lowStockItems = items.filter(
    (item) => item.minStock !== undefined && item.quantity <= item.minStock,
  );

  const [query, setQuery] = useState("");
  const visible = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Panel
      open={open}
      onOpenChange={onOpenChange}
      title="Inventory"
      hint="Stock on hand across all products"
    >
      <div className="space-y-4">
        {/* Summary Stats */}
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-muted/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-2">
              <Package className="h-4 w-4 text-muted-foreground" />
              <p className="text-sm font-medium text-muted-foreground">
                Total Items
              </p>
            </div>
            <p className="text-2xl font-bold">{totalStock}</p>
          </div>
          <div className="bg-muted/50 rounded-lg p-4">
            <div className="flex items-center gap-2 mb-2">
              {lowStockItems.length > 0 ? (
                <TrendingDown className="h-4 w-4 text-red-500" />
              ) : (
                <TrendingUp className="h-4 w-4 text-green-500" />
              )}
              <p className="text-sm font-medium text-muted-foreground">
                Low Stock Items
              </p>
            </div>
            <p className="text-2xl font-bold">{lowStockItems.length}</p>
          </div>
        </div>

        {/* Inventory Table */}
        <input
          type="search"
          aria-label="Search products"
          placeholder="Search products"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {items.length && !visible.length ? (
          <p>No matching products.</p>
        ) : items.length > 0 ? (
          <ul className="work-items">
            {visible.map((item) => {
              const low =
                item.minStock !== undefined && item.quantity <= item.minStock;
              return (
                <li key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    <p>
                      {item.category && item.category + " · "}
                      {item.price != null
                        ? "GH₵" + item.price.toFixed(2)
                        : "No price"}
                    </p>
                  </div>
                  <div>
                    <Badge
                      variant={
                        low || !item.quantity ? "destructive" : "secondary"
                      }
                    >
                      {!item.quantity
                        ? "Out of stock"
                        : low
                          ? "Low stock"
                          : "In stock"}{" "}
                      · {item.quantity}
                    </Badge>
                    {item.minStock != null && <p>Minimum {item.minStock}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <Package className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>No inventory items found</p>
          </div>
        )}

        {/* Low Stock Warning */}
        {lowStockItems.length > 0 && (
          <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
            <div className="flex items-center gap-2 text-red-700 dark:text-red-400 mb-2">
              <TrendingDown className="h-4 w-4" />
              <p className="font-semibold">Low Stock Alert</p>
            </div>
            <p className="text-sm text-red-600 dark:text-red-400">
              {lowStockItems.length} item(s) are at or below minimum stock
              level. Consider restocking soon.
            </p>
          </div>
        )}
      </div>
    </Panel>
  );
}
