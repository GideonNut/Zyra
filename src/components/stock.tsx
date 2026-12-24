"use client";
import { useOption } from "./view-options";
import { useState } from "react";
import type { Shop, Product } from "./local-shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Panel } from "./workspace";
import { SelectControl } from "@/design-system/select";
import {
  Package,
  Plus,
  Search,
  SlidersHorizontal,
} from "@/design-system/icons";
import { minor, productOptions } from "./stock-fields";

export default function Stock({ shop }: { shop: Shop }) {
  const products = shop.data?.products ?? [];
  const manage = shop.can("stock.manage");
  const categories = Array.from(
    new Set(products.map((p) => p.category).filter((c): c is string => !!c)),
  ).sort();
  const [category, setCategory] = useState("");
  const [parent, setParent] = useState<Product>();
  function categoryField(current = "") {
    return (
      <label>
        Category
        <Input
          list="category-options"
          name="category"
          maxLength={60}
          defaultValue={current}
          placeholder="Choose or enter a category"
        />
        <datalist id="category-options">
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </label>
    );
  }
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [details, setDetails] = useState<Product>();
  const levels = ["All","Low stock","Out of stock","In stock"];
  const [level, setLevel] = useOption("stockLevel","All",levels);
  const [limit, setLimit] = useState(10);
  const [delta, setDelta] = useState("");
  const selected = products.find((p) => p.sku === editing);
  const adjust = !!editing;
  function state(p: Product) {
    return !Number(p.quantity)
      ? "Out of stock"
      : Number(p.quantity) <= Number(p.minimum || 0)
        ? "Low stock"
        : "In stock";
  }
  const filtered = products.filter(
    (p) =>
      (!category || category === p.category) &&
      (level === "All" || state(p) === level) &&
      (p.name + " " + p.sku).toLowerCase().includes(query.trim().toLowerCase()),
  );
  function edit(sku: string, base?: Product) {
    setParent(base);
    shop.setError("");
    setDelta("");
    setEditing(sku);
  }
  return (
    <div className="daily">
      <div className="daily-heading">
        <h1>{manage ? "Manage stock" : "Inventory"}</h1>
        {manage && (
          <Button onClick={() => edit("")}>
            <Plus />
            New product
          </Button>
        )}
      </div>
      <section>
        <div className="daily-strip">
          <strong className="flex flex-wrap gap-3">
            <span>
              {products.length} {products.length === 1 ? "product" : "products"}
            </span>
            <span>
              {products
                .reduce((n, p) => n + Number(p.quantity ?? 0), 0)
                .toLocaleString("en-GH", { maximumFractionDigits: 6 })}{" "}
              units
            </span>
          </strong>
          <label className="stock-search">
            <Search size={18} />
            <Input
              type="search"
              placeholder="Search products or SKU"
              aria-label="Search products or SKU"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <div className="work-card daily-transactions">
          <div className="catalog-top">
            <h2>Products</h2>
            {categories.length > 0 && (
              <SelectControl
                aria-label="Filter by category"
                value={category}
                onChange={setCategory}
                options={[
                  { value: "", label: "All categories" },
                  ...categories.map((c) => ({ value: c, label: c })),
                ]}
              />
            )}
          </div>
          <div className="work-filters-row stock-filters">
            {levels.map((v) => (
              <Button
                key={v}
                variant={level === v ? "default" : "outline"}
                aria-pressed={level === v}
                onClick={() => setLevel(v)}
              >
                <span>{v}</span>
                <span className="stock-count">
                  {
                    products.filter(
                      (p) =>
                        (!category || category === p.category) &&
                        (v === "All" || state(p) === v),
                    ).length
                  }
                </span>
              </Button>
            ))}
          </div>
          {!filtered.length && (
            <p className="daily-empty">
              {query || level !== "All"
                ? "No matching products."
                : "No products in stock yet."}
            </p>
          )}
          {filtered.slice(0,limit).map((p) => (
            <div key={p.id} className="management-row catalog-row">
              <div className="product-name">
                <span>
                  <Package size={22} />
                </span>
                <div>
                  <strong>{p.name}</strong>
                  <small className="sku-detail">
                    <span>{p.sku}</span>
                    {p.category && <span>{p.category}</span>}
                  </small>
                </div>
              </div>
              <div>
                <small>Unit price</small>GH₵
                {Number(p.price).toLocaleString("en-GH", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
              <div>
                <small
                  className={state(p) === "In stock" ? "" : "work-warning"}
                >
                  {state(p)}
                </small>
                {p.quantity ?? 0}
              </div>
              {manage && (
                <div className="daily-controls">
                  {!p.parentSku && (
                    <Button variant="outline" onClick={() => edit("", p)}>
                      <Plus />
                      Add variant
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      shop.setError("");
                      setDetails(p);
                    }}
                  >
                    Edit product
                  </Button>
                  <Button variant="outline" onClick={() => edit(p.sku)}>
                    <SlidersHorizontal />
                    Adjust stock
                  </Button>
                </div>
              )}
            </div>
          ))}
          {filtered.length > limit && <Button variant="outline" onClick={()=>setLimit(limit+10)}>Show more</Button>}
        </div>
      </section>
      {manage && (
        <Panel
          open={!!details}
          onOpenChange={(v) => {
            if (!v) setDetails(undefined);
          }}
          title="Edit product"
        >
          {details && (
            <form
              key={details.id}
              className="grid gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                if (
                  await shop.run({
                    action: "editProduct",
                    sku: details.sku,
                    name: form.get("name"),
                    category: form.get("category"),
                    priceMinor: minor(String(form.get("price"))),
                    minimum: form.get("minimum"),
                  })
                )
                  setDetails(undefined);
              }}
            >
              <label>
                Product name
                <Input
                  required
                  maxLength={160}
                  name="name"
                  defaultValue={details.name}
                />
              </label>
              {categoryField(details.category)}
              <label>
                Unit price (GHS)
                <Input
                  required
                  name="price"
                  inputMode="decimal"
                  pattern="[0-9]+([.][0-9]{1,2})?"
                  defaultValue={details.price}
                />
              </label>
              <label>
                Low stock at
                <Input
                  required
                  name="minimum"
                  inputMode="numeric"
                  pattern="[0-9]{1,12}"
                  defaultValue={details.minimum ?? 0}
                />
              </label>
              {shop.error && <p role="alert">{shop.error}</p>}
              <Button disabled={shop.busy}>Save product</Button>

            </form>
          )}
        </Panel>
      )}
      {manage && (
        <Panel
          open={editing !== null}
          onOpenChange={(v) => {
            if (!v) setEditing(null);
          }}
          title={
            adjust ? "Adjust stock" : parent ? "Add variant" : "New product"
          }
          hint={
            adjust ? "Enter a negative quantity to remove units." : parent?.name
          }
        >
          <form
            key={String(adjust)}
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fields = new FormData(form);
              const field = (name: string) => String(fields.get(name)).trim();
              const sku = field("sku");
              const saved = await shop.run(
                adjust
                  ? {
                      action: "adjust",
                      sku,
                      delta: field("delta"),
                      reason: field("reason"),
                    }
                  : {
                      action: "product",
                      sku,
                      name: parent
                        ? parent.name
                            .slice(0, 159 - field("variant").length)
                            .trimEnd() +
                          " " +
                          field("variant")
                        : field("name"),
                      ...(parent
                        ? { parentSku: parent.sku, variant: field("variant") }
                        : { category: field("category") }),
                      minimum: field("minimum"),
                      opening: field("opening"),
                      priceMinor: minor(field("price")),
                      costMinor: minor(field("cost")),
                    },
              );
              if (saved) {
                form.reset();
                if (!adjust) {
                  setQuery("");
                  setCategory("");
                  setLevel("All");
                }
                setEditing(null);
              }
            }}
          >
            {adjust ? (
              <>
                <label>
                  Product
                  <SelectControl
                    name="sku"
                    required
                    value={editing ?? ""}
                    onChange={edit}
                    options={productOptions(products)}
                  />
                </label>
                <label>
                  Quantity change
                  <Input
                    name="delta"
                    required
                    type="number"
                    step="0.000001"
                    min={-Number(selected?.quantity ?? 0)}
                    value={delta}
                    onChange={(e) => setDelta(e.target.value)}
                  />
                </label>
                <p className="work-inset" role="status">
                  Current stock {selected?.quantity ?? 0}
                  <br />
                  After adjustment{" "}
                  {Number(
                    (Number(selected?.quantity ?? 0) + Number(delta)).toFixed(
                      6,
                    ),
                  )}
                </p>
                <label>
                  Reason
                  <Input
                    name="reason"
                    key={Number(delta) < 0 ? "reduce" : "restock"}
                    required
                    defaultValue={Number(delta) < 0 ? "" : "Restock"}
                    placeholder={
                      Number(delta) < 0
                        ? "Why is stock being removed?"
                        : "Reason for change"
                    }
                  />
                </label>
              </>
            ) : (
              <>
                {parent ? (
                  <label>
                    Variant
                    <Input
                      name="variant"
                      required
                      maxLength={60}
                      placeholder="e.g. Large, blue"
                    />
                  </label>
                ) : (
                  <>
                    <label>
                      Product name
                      <Input name="name" required maxLength={160} />
                    </label>
                    {categoryField()}
                  </>
                )}
                <label>
                  SKU
                  <Input name="sku" maxLength={64} required />
                </label>
                <div className="stock-fields">
                  <label>
                    Unit price (GHS)
                    <Input
                      name="price"
                      inputMode="decimal"
                      required
                      defaultValue={parent?.price}
                      pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    />
                  </label>
                  <label>
                    Unit cost (GHS)
                    <Input
                      name="cost"
                      inputMode="decimal"
                      required
                      defaultValue="0"
                      pattern="[0-9]{1,12}([.][0-9]{1,2})?"
                    />
                  </label>
                  <label>
                    Opening stock
                    <Input
                      name="opening"
                      inputMode="numeric"
                      required
                      defaultValue="0"
                      pattern="[0-9]{1,12}"
                    />
                  </label>
                  <label>
                    Low stock at
                    <Input
                      name="minimum"
                      inputMode="numeric"
                      required
                      defaultValue={parent?.minimum ?? 0}
                      pattern="[0-9]{1,12}"
                    />
                  </label>
                </div>
              </>
            )}
            {shop.error && <p role="alert">{shop.error}</p>}
            <Button className="w-full" disabled={shop.busy}>
              {adjust
                ? "Save adjustment"
                : parent
                  ? "Save variant"
                  : "Save product"}
            </Button>
          </form>
        </Panel>
      )}
    </div>
  );
}
