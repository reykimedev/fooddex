import {
  accents, catalogTagName, categoryColour, categoryIcon, colourNames, dark, filterProducts, filterTypesByTag, formNames, householdTags, iconName, icons, parseQuery, productGroups, productLook, productTypeName, radii, rankSearch,
  searchIcons, searchWords, shownLabels, sortBySearch, suggestIcon, tagChips, typeLook, typeName,
  type Colour, type ItemType, type Product, type ProductFilter,
} from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { memo, type ReactNode, startTransition, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Animated, FlatList, Image, Pressable, ScrollView, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { api, onWeb } from './api';
import { pickerListHeight } from './CatalogPicker';
import { FavouriteStar } from './Favourites';
import { Ingredients } from './Ingredients';
import { useNav } from './nav';
import { MinFill } from './MinFill';
import { Repeat } from './Repeat';
import { RecentSearches, useSearchHistory } from './SearchHistory';
import { OpenedDays } from './OpenedDays';
import { SoldAt } from './SoldAt';
import { storage } from './storage';
import { useTabSwipe } from './tabSwipe';
import {
  BackHeader, Button, Card, Check, Chip, Choice, Empty, Field, Glyph, Icon, IconButton, Pill, s, SectionTitle, Segmented, Sheet, SheetScroll, Stepper, Text, useWide,
} from './ui';
import { ShareOff } from './ShareOff';
import { TypePriceRange } from './TypePriceRange';
import { ProductFilters, TagEditor, TagRow } from './CatalogFilters';

/** A type's colour, or its category's. */
export const typeColour = (t: { colour: Colour | null; category: string }): Colour => t.colour ?? categoryColour(t.category);
/** A type's icon, or the one its name suggests. */
export const typeIcon = (t: { icon: string | null; name_en: string; name_de: string }) => t.icon ?? suggestIcon(`${t.name_en} ${t.name_de}`);

/** Icon grid and colour swatches, shared by items and products. The icon that fits the name comes first. */
export function LookPicker({ name, icon, colour, auto, onIcon, onColour }: {
  name: string; icon: string; colour: Colour | null; auto: Colour; onIcon: (i: string) => void; onColour: (c: Colour | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const shown = accents[colour ?? auto];
  const [more, setMore] = useState(false);
  const [q, setQ] = useState('');
  const hint = suggestIcon(name);
  const all = [...new Set([icon, hint, ...Object.keys(icons)])];
  // Two rows at first (the current and suggested icons lead), the rest on request or by searching.
  const searching = !!q.trim();
  const listed = searching ? searchIcons(q) : more ? all : all.slice(0, 13);
  return (
    <>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.colour')}</Text>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <Pressable onPress={() => onColour(null)} accessibilityRole="radio" accessibilityState={{ selected: colour === null }}
            style={{ height: 36, paddingHorizontal: 12, borderRadius: 18, justifyContent: 'center', borderWidth: 2, borderColor: colour === null ? dark.text : dark.lineStrong }}>
            <Text style={{ fontSize: 13, fontWeight: '600' }}>{t('item.colourAuto')}</Text>
          </Pressable>
          {colourNames.filter((c) => c !== 'green').map((c) => (
            <Pressable key={c} onPress={() => onColour(c)} accessibilityRole="radio" accessibilityState={{ selected: c === colour }} accessibilityLabel={c}
              style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: accents[c], borderWidth: 3, borderColor: c === colour ? dark.text : 'transparent' }} />
          ))}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 12, color: dark.muted }}>{t('place.icon')}</Text>
        <Field value={q} onChange={setQ} placeholder={t('item.searchIcons')} />
        {searching && listed.length === 0 && <Text style={s.muted}>{t('item.noIcons', { q: q.trim() })}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {listed.map((ic) => (
            <Pressable key={ic} onPress={() => onIcon(ic)} accessibilityRole="radio" accessibilityState={{ selected: ic === icon }} accessibilityLabel={iconName(ic, i18n.language)}
              style={{ width: 44, height: 44, borderRadius: radii.button, borderWidth: 1.5, borderColor: ic === icon ? shown : dark.line, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={ic} size={22} color={ic === icon ? shown : dark.muted} />
            </Pressable>
          ))}
          {!more && !searching && (
            <Pressable onPress={() => setMore(true)} accessibilityRole="button" accessibilityLabel={t('item.moreIcons', { count: all.length - listed.length })}
              style={{ height: 44, paddingHorizontal: 12, borderRadius: radii.button, borderWidth: 1.5, borderColor: dark.line, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: dark.text }}>{t('item.moreIcons', { count: all.length - listed.length })}</Text>
            </Pressable>
          )}
        </View>
      </View>
    </>
  );
}

/** A compact category field: shows the chosen one, opens a short searchable list under it. */
export function CategorySelect({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const all = [...new Set([...(cats.data ?? []), value])];
  const shown = q ? all.filter((c) => c.toLowerCase().includes(q.toLowerCase())) : all;
  const pick = (c: string) => { onChange(c); setOpen(false); setQ(''); };
  const dot = (c: string) => <Icon name={categoryIcon(c)} size={18} color={accents[categoryColour(c)]} />;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ fontSize: 12, color: dark.muted }}>{label}</Text>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="combobox" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}: ${value}`}
        style={[s.row, { height: 48, paddingHorizontal: 14, gap: 10, borderRadius: radii.button, borderWidth: 1.5, borderColor: open ? dark.text : dark.lineStrong, backgroundColor: dark.ground }]}>
        {dot(value)}
        <Text style={[s.text, { flex: 1 }]} numberOfLines={1}>{value}</Text>
        <Glyph name={open ? 'up' : 'down'} size={18} color={dark.muted} />
      </Pressable>
      {open && (
        <View style={{ borderRadius: radii.button, borderWidth: 1, borderColor: dark.lineStrong, backgroundColor: dark.surface, overflow: 'hidden' }}>
          {all.length > 8 && <View style={{ padding: 8 }}><Field value={q} onChange={setQ} placeholder={t('item.searchCategory')} /></View>}
          <SheetScroll style={{ maxHeight: 264 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {shown.map((c) => (
              <Pressable key={c} onPress={() => pick(c)} accessibilityRole="radio" accessibilityState={{ selected: c === value }}
                style={({ pressed }) => [s.row, { minHeight: 44, paddingHorizontal: 14, gap: 10, backgroundColor: c === value || pressed ? dark.ground : 'transparent' }]}>
                {dot(c)}
                <Text style={[s.text, { flex: 1 }]}>{c}</Text>
                {c === value && <Glyph name="check" size={16} color={accents.mint} />}
              </Pressable>
            ))}
          </SheetScroll>
        </View>
      )}
    </View>
  );
}

/** Square tile with an item's icon in its colour (catalog, rows, headers). */
export function LookTile({ icon, colour, size = 40, onPress, label }: { icon: string; colour: string; size?: number; onPress?: () => void; label?: string }) {
  const inner = (
    <View style={{ width: size, height: size, borderRadius: size > 60 ? radii.card : radii.button, borderWidth: 1.5, borderColor: colour, backgroundColor: dark.surface, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.55} color={colour} />
    </View>
  );
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>{inner}</Pressable> : inner;
}

const CLOSED_KEY = 'fooddex.catalogClosed';

/**
 * Its content is not redrawn while hidden, nor while `frozen` (the tab button has moved on, the list not
 * yet), so lighting a tab button is quick and a switch draws only the list coming into view. A hidden
 * list catches up when shown again.
 */
/**
 * The two catalog lists lie on top of each other; the one not shown is see-through. Unlike taking it out of
 * the layout, it keeps its size and its drawn rows, so showing it again needs no new layout pass.
 */
const paneStyle = (shown: boolean) => [StyleSheet.absoluteFill, { opacity: shown ? 1 : 0, zIndex: shown ? 1 : 0 }];

const WhileShown = memo(({ children }: { shown: boolean; frozen?: boolean; children: ReactNode }) => <>{children}</>,
  (_was, now) => !now.shown || !!now.frozen);

/** One row of a catalog pane; `top` is the space above it. */
type PaneRow =
  | { key: string; kind: 'heading'; title: string; colour: string; count: number; top: number }
  | { key: string; kind: 'tiles'; list: ItemType[]; top: number }
  | { key: string; kind: 'export'; top: number }
  | { key: string; kind: 'product'; p: Product; first: boolean; last: boolean; top: number };

/**
 * The catalog in two tabs: Items (Milk, Mustard, the household's own) as tiles by category, like the list
 * mockup, your own first; and Products, every exact product by category, each opening its product page.
 */
export function CatalogScreen() {
  const { t, i18n } = useTranslation();
  const nav = useNav();
  const wide = useWide();
  const [q, setQ] = useState('');
  const recent = useSearchHistory('catalog', q);
  // `tab` lights the tab button; `pane` is the list shown under it. A tap lights the button at once and
  // shows the new list once it is drawn, the old one staying until then. A swipe switches both together,
  // while the content is slid out of sight.
  const [tab, setTab] = useState<'items' | 'products'>('items');
  const [pane, setPane] = useState(tab);
  const tapTab = (v: typeof tab) => { setTab(v); startTransition(() => setPane(v)); };
  const swipeTabs = useTabSwipe(['items', 'products'] as const, tab, (v) => { setTab(v); setPane(v); });
  const [editing, setEditing] = useState<ItemType | null>(null);
  const [creating, setCreating] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProductFilter>({});
  // Every item, for the household's tags; every product, filtered here by what is in it (works offline too).
  const allTypes = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  // Fetched right away, not on the first switch to Products, so that tab usually has its data ready.
  const allProducts = useQuery({ queryKey: ['products', ''], queryFn: () => api.products('') });
  const cats = useQuery({ queryKey: ['categories'], queryFn: api.categories });
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const share = useMutation({ mutationFn: () => api.exportCustomTypes().then(shareExport) });
  const productTags = householdTags(allTypes.data ?? []);
  // Searched here, on the device: best match first, a name in either language counting (#254).
  const lang = i18n.language;
  const searching = !!q.trim();
  const types = { data: useMemo(() => allTypes.data && (searching ? rankSearch(allTypes.data, q, (x) => typeLook(x, typeName(x, lang) || x.name_de)) : allTypes.data),
    [allTypes.data, q, searching, lang]), isPending: allTypes.isPending };
  // Tag chips: the household's own; a search adds the starter tags (Pasta, Swiss cheese) of the items it finds.
  const tags = searching ? tagChips(types.data ?? [], lang) : productTags;
  const products = useMemo(() => {
    const tagsById = new Map((allTypes.data ?? []).map((x) => [x.id, searchWords(x)]));
    const found = filterProducts(allProducts.data ?? [], { ...filter, q }, (id) => tagsById.get(id) ?? []);
    return sortBySearch(found, parseQuery(q).words.join(' '), (p) => ({ ...productLook(p), deep: [p.category, p.details.ingredients, ...(tagsById.get(p.type_id ?? -1) ?? [])] }));
  }, [allProducts.data, allTypes.data, filter, q]);
  const pgroups = useMemo(() => productGroups(products, cats.data, searching), [products, cats.data, searching]);
  const filtering = !!q.trim() || !!filter.labels?.length || !!filter.without?.length || !!filter.tag;
  const shown = filterTypesByTag(types.data ?? [], tag);
  const own = shown.filter((x) => x.key === null);
  // In the order they come: by category without a search, the best match's category first with one.
  const groups = new Map<string, ItemType[]>();
  for (const x of shown) if (x.key !== null) groups.set(x.category, [...(groups.get(x.category) ?? []), x]);
  // Your own items lead, unless a search matches a catalog item better.
  const ownFirst = !searching || groups.size === 0 || shown.indexOf(own[0]) < shown.findIndex((x) => x.key !== null);
  // Collapsed categories, remembered on this device (#93); a search opens them all.
  const [closed, setClosed] = useState<Set<string>>(new Set());
  useEffect(() => {
    storage.get(CLOSED_KEY).then((v) => { if (v?.startsWith('[')) setClosed(new Set(JSON.parse(v) as string[])); }).catch(() => {});
  }, []);
  const toggle = (cat: string) => {
    const n = new Set(closed);
    if (n.has(cat)) n.delete(cat); else n.add(cat);
    setClosed(n);
    storage.set(CLOSED_KEY, JSON.stringify([...n])).catch(() => {});
  };
  // One category only, picked from the chip row.
  const [only, setOnly] = useState<string | null>(null);
  const isOpen = (cat: string) => !!q.trim() || !!only || !closed.has(cat);
  // Small tiles: four a row on the phone; on a wide window as many as fit at about 96 px (#94).
  const { width: screen } = useWindowDimensions();
  const room = Math.min(1240, screen - 248) - 28;
  const cols = wide ? Math.max(8, Math.floor((room + 8) / 104)) : 4;
  const tile = wide ? (room - 8 * (cols - 1)) / cols : '23.4%';
  // One row of tiles. The grid is cut into rows of `cols` so the list below only draws the rows near
  // the screen (about a thousand tiles otherwise, drawn all at once on every visit).
  const tileRow = (list: ItemType[]) => (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {list.map((x) => {
        const c = accents[typeColour(x)];
        return (
          <Pressable key={x.id} onPress={() => nav.go({ name: 'type', id: x.id })} onLongPress={() => setEditing(x)}
            accessibilityRole="button" accessibilityLabel={typeName(x, i18n.language)}
            style={({ pressed }) => ({ width: tile, aspectRatio: 1, borderRadius: radii.button, borderWidth: 1.5, borderColor: c, backgroundColor: dark.surface,
              alignItems: 'center', justifyContent: 'center', gap: 3, padding: 4, opacity: pressed ? 0.8 : 1 })}>
            <Icon name={typeIcon(x)} size={22} color={c} />
            <Text numberOfLines={2} style={{ fontSize: 11, fontWeight: '600', textAlign: 'center' }}>{typeName(x, i18n.language)}</Text>
            {x.in_stock > 0 && <Text style={{ fontSize: 10, color: dark.muted }}>{t('catalog.atHome', { n: x.in_stock })}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
  /** A category's heading, then its tiles in rows of `cols` (8 below the heading, 6 between rows, as before). */
  const tileSection = (rows: PaneRow[], title: string, colour: string, list: ItemType[]) => {
    rows.push({ key: `h:${title}`, kind: 'heading', title, colour, count: list.length, top: 14 });
    if (!isOpen(title)) return;
    for (let n = 0; n < list.length; n += cols) rows.push({ key: `t:${title}:${n}`, kind: 'tiles', list: list.slice(n, n + cols), top: n ? 6 : 8 });
  };
  const heading = (title: string, colour: string, count?: number) => (
    <Pressable onPress={() => toggle(title)} hitSlop={6} accessibilityRole="button" accessibilityState={{ expanded: isOpen(title) }}
      style={[s.row, { gap: 8, minHeight: 28 }]}>
      <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: colour }} />
      <Text style={{ flex: 1, fontSize: 12, fontWeight: '700', letterSpacing: 1, color: dark.muted }}>{title.toUpperCase()}</Text>
      {count != null && <Text style={{ fontSize: 12, color: dark.faint }}>{count}</Text>}
      <Glyph name={isOpen(title) ? 'up' : 'down'} size={14} color={dark.faint} />
    </Pressable>
  );
  const shownCats = (cats: string[]) => (only ? cats.filter((c) => c === only) : cats);
  const chipRow = (cats: string[]) => cats.length > 1 && (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flexGrow: 0 }}>
      {[null, ...cats].map((c) => {
        const on = only === c;
        return (
          <Pressable key={c ?? '*'} onPress={() => setOnly(c)} accessibilityRole="radio" accessibilityState={{ selected: on }}
            style={{ height: 32, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: on ? dark.text : dark.ground, borderWidth: 1, borderColor: on ? dark.text : dark.lineStrong }}>
            <Text style={{ color: on ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{c ?? t('catalog.allCategories')}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
  // Both panes are flat lists of rows (headings, rows of tiles, product rows) so only what is near the
  // screen gets drawn; the filters and chips on top stay drawn, being the list's header.
  const itemRows: PaneRow[] = [];
  const ownSection = () => {
    if (own.length === 0 || only) return;
    tileSection(itemRows, t('catalog.own'), accents.mint, own);
    if (!q && isOpen(t('catalog.own')) && me.data?.user.role === 'owner') itemRows.push({ key: 'export', kind: 'export', top: 14 });
  };
  if (ownFirst) ownSection();
  for (const cat of shownCats([...groups.keys()])) tileSection(itemRows, cat, accents[categoryColour(cat)], groups.get(cat)!);
  if (!ownFirst) ownSection();
  const productRows: PaneRow[] = [];
  for (const g of pgroups) {
    if (only && g.category !== only) continue;
    productRows.push({ key: `h:${g.category}`, kind: 'heading', title: g.category, colour: accents[categoryColour(g.category)], count: g.products.length, top: 14 });
    if (isOpen(g.category)) {
      g.products.forEach((p, n) => productRows.push({ key: `p:${p.id}`, kind: 'product', p, first: n === 0, last: n === g.products.length - 1, top: n ? 0 : 8 }));
    }
  }
  const renderRow = ({ item: r }: { item: PaneRow }) => {
    if (r.kind === 'heading') return <View style={{ marginTop: r.top }}>{heading(r.title, r.colour, r.count)}</View>;
    if (r.kind === 'tiles') return <View style={{ marginTop: r.top }}>{tileRow(r.list)}</View>;
    if (r.kind === 'export') {
      return (
        <View style={{ gap: 6, marginTop: r.top }}>
          <Button kind="quiet" icon="link" label={t('catalog.export')} disabled={share.isPending} onPress={() => share.mutate()} />
          <Text style={s.muted}>{share.isError ? t('common.error') : t('catalog.exportHint')}</Text>
        </View>
      );
    }
    // A product row is one slice of the category's card: the first has its top edge, the last its bottom.
    return (
      <View style={[s.card, { marginTop: r.top, gap: 0, paddingVertical: 0, borderTopWidth: r.first ? 1 : 0, borderBottomWidth: r.last ? 1 : 0,
        paddingTop: r.first ? 4 : 0, paddingBottom: r.last ? 4 : 0,
        borderTopLeftRadius: r.first ? radii.card : 0, borderTopRightRadius: r.first ? radii.card : 0,
        borderBottomLeftRadius: r.last ? radii.card : 0, borderBottomRightRadius: r.last ? radii.card : 0 }]}>
        <ProductRow p={r.p} first={r.first} />
      </View>
    );
  };
  const listProps = {
    contentContainerStyle: { padding: 14, paddingBottom: 120 },
    keyboardShouldPersistTaps: 'handled' as const,
    initialNumToRender: 14, maxToRenderPerBatch: 10, windowSize: 9,
  };
  const onItems = tab === 'items';
  const loading = <View style={{ paddingVertical: 48, alignItems: 'center' }}><ActivityIndicator size="large" color={accents.mint} /></View>;
  return (
    <View style={s.screen}>
      <BackHeader title={t('catalog.title')}
        kicker={onItems ? t('place.items', { count: shown.length }) : t('catalog.products', { count: products.length })}
        right={<IconButton glyph="plus" label={t('type.new')} onPress={() => setCreating(true)} />}>
        <Field value={q} onChange={setQ} placeholder={t(onItems ? 'catalog.search' : 'catalog.searchProducts')} onSubmit={() => recent.record(q)} />
        <Segmented value={tab} onChange={tapTab} style={{ marginTop: 10 }}
          options={[['items', t('catalog.tabItems'), shown.length], ['products', t('catalog.tabProducts'), allProducts.data ? products.length : undefined]]} />
      </BackHeader>
      <Animated.View {...swipeTabs.handlers} style={[{ flex: 1 }, swipeTabs.style]}>
      {/* Both lists stay drawn (each only its rows near the screen) and a switch only shows the other one,
          so the new tab is there at once, slides in with its content and keeps where it was scrolled to. */}
      <View style={paneStyle(pane === 'items')} pointerEvents={pane === 'items' ? 'auto' : 'none'} aria-hidden={pane !== 'items'}>
      <WhileShown shown={pane === 'items'} frozen={pane !== tab}>
      <FlatList data={itemRows} renderItem={renderRow} keyExtractor={(r) => r.key} {...listProps}
        ListHeaderComponent={(
          <View style={{ gap: 14 }}>
            <Text style={s.muted}>{t('catalog.hint')}</Text>
            {!q.trim() && <RecentSearches history={recent} onPick={setQ} />}
            <TagRow tags={tags} value={tag} onChange={setTag} />
            {types.isPending && loading}
            {types.data?.length === 0 && <Empty>{q ? t('catalog.none') : t('catalog.empty')}</Empty>}
            {!!types.data?.length && shown.length === 0 && <Empty>{t('filter.noItem')}</Empty>}
            {chipRow([...groups.keys()])}
          </View>
        )} />
      </WhileShown>
      </View>
      <View style={paneStyle(pane === 'products')} pointerEvents={pane === 'products' ? 'auto' : 'none'} aria-hidden={pane !== 'products'}>
      <WhileShown shown={pane === 'products'} frozen={pane !== tab}>
      <FlatList data={productRows} renderItem={renderRow} keyExtractor={(r) => r.key} {...listProps}
        ListHeaderComponent={(
          <View style={{ gap: 14 }}>
            <Text style={s.muted}>{t('catalog.productsHint')} {t('filter.searchHint')}</Text>
            {!q.trim() && <RecentSearches history={recent} onPick={setQ} />}
            <ProductFilters value={filter} onChange={setFilter} tags={productTags} />
            {allProducts.isPending && loading}
            {allProducts.isError && <Empty>{t('common.error')}</Empty>}
            {allProducts.data?.length === 0 && <Empty>{t('catalog.productsEmpty')}</Empty>}
            {!!allProducts.data?.length && products.length === 0 && <Empty>{filtering && !q ? t('filter.none') : t('catalog.noProductMatch')}</Empty>}
            {chipRow(pgroups.map((g) => g.category))}
          </View>
        )} />
      </WhileShown>
      </View>
      </Animated.View>
      <TypeSheet type={editing} open={!!editing} onClose={() => setEditing(null)} />
      <TypeSheet open={creating} onClose={() => setCreating(false)} initialName={q} onCreated={(id) => nav.go({ name: 'type', id })} />
    </View>
  );
}

/** One exact product in the catalog: its brand, the item it belongs to and how many are at home. Opens its page. */
function ProductRow({ p, first }: { p: Product; first: boolean }) {
  const { t, i18n } = useTranslation();
  const nav = useNav();
  const item = productTypeName(p, i18n.language);
  return (
    <Pressable onPress={() => nav.go({ name: 'item', id: p.id })} accessibilityRole="button" accessibilityLabel={p.name}
      style={[s.row, { paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderColor: dark.line }]}>
      <LookTile icon={p.icon ?? suggestIcon(`${p.name} ${p.type_name_en ?? ''}`)} colour={accents[p.colour ?? categoryColour(p.category)]} />
      <View style={{ flex: 1 }}>
        <Text style={s.text} numberOfLines={1}>{p.name}</Text>
        <Text style={s.muted} numberOfLines={1}>
          {[p.brand, item ?? t('catalog.noItem'), p.in_stock ? t('catalog.atHome', { n: p.in_stock }) : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Glyph name="next" size={18} color={dark.muted} />
    </Pressable>
  );
}

/** Hands the export over: a JSON file download in the browser, the share sheet on the phone. */
async function shareExport(data: { items: unknown[] }) {
  const json = JSON.stringify(data, null, 2);
  if (onWeb) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `fooddex-own-items-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  } else {
    await Share.share({ title: 'Fooddex', message: json });
  }
}

/** Edit an item (names, category, icon, colour, form), or create one when no type is given. */
export function TypeSheet({ type, open, onClose, initialName = '', onCreated }: {
  type?: ItemType | null; open: boolean; onClose: () => void; initialName?: string; onCreated?: (id: number) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose}>
      {open && <TypeForm key={type?.id ?? 'new'} type={type ?? null} initialName={initialName} onDone={(id) => { onClose(); if (!type && id) onCreated?.(id); }} />}
    </Sheet>
  );
}

function TypeForm({ type, initialName, onDone }: { type: ItemType | null; initialName: string; onDone: (id?: number) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const de = i18n.language.startsWith('de');
  const [nameDe, setNameDe] = useState(type?.name_de ?? (de ? initialName : ''));
  const [nameEn, setNameEn] = useState(type?.name_en ?? (de ? '' : initialName));
  const [category, setCategory] = useState(type?.category ?? 'Other');
  const [icon, setIcon] = useState(type ? typeIcon(type) : suggestIcon(initialName));
  const [colour, setColour] = useState<Colour | null>(type?.colour ?? null);
  const [form, setForm] = useState<string | null>(type?.form ?? null);
  const [tags, setTags] = useState<string[]>(type?.tags ?? []);
  const known = householdTags(useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') }).data ?? []);
  const fields = () => ({ name_de: (nameDe || nameEn).trim(), name_en: (nameEn || nameDe).trim(), category, icon, colour, form, tags });
  const save = useMutation({
    mutationFn: async () => (type ? api.updateType(type.id, fields()) : api.createType(fields())),
    onSuccess: (x) => { qc.invalidateQueries(); onDone(x.id); },
  });
  const ok = !!(nameDe.trim() || nameEn.trim()) && !save.isPending;
  return (
    <SheetScroll style={{ maxHeight: 600 }} contentContainerStyle={{ gap: 14 }} keyboardShouldPersistTaps="handled">
      <View style={[s.row, { gap: 12 }]}>
        <LookTile icon={icon} colour={accents[colour ?? categoryColour(category)]} size={52} />
        <View style={{ flex: 1 }}>
          <Text style={s.h2}>{type ? typeName(type, i18n.language) : t('type.new')}</Text>
          <Text style={s.muted}>{type ? t(type.key ? 'type.starter' : 'type.own') : t('type.own')}</Text>
        </View>
      </View>
      <Field label={t('type.nameDe')} value={nameDe} onChange={setNameDe} autoFocus={!type && de} />
      <Field label={t('type.nameEn')} value={nameEn} onChange={setNameEn} autoFocus={!type && !de} />
      <CategorySelect label={t('type.category')} value={category} onChange={setCategory} />
      <LookPicker name={`${nameEn} ${nameDe}`} icon={icon} colour={colour} auto={categoryColour(category)} onIcon={setIcon} onColour={setColour} />
      <Choice label={t('type.form')} value={form} onChange={setForm} options={[[null, t('form.none')], ...formNames.map((f) => [f, t(`form.${f}`)] as [string, string])]} />
      <TagEditor value={tags} onChange={setTags} known={known} />
      <Button label={type ? t('common.save') : t('type.new')} disabled={!ok} onPress={() => save.mutate()} />
    </SheetScroll>
  );
}

/** One item (Milk): every product of it, how many at home of any kind, and its restock rule. */
export function TypeScreen({ id }: { id: number }) {
  const { t, i18n } = useTranslation();
  const nav = useNav();
  const qc = useQueryClient();
  const type = useQuery({ queryKey: ['type', id], queryFn: () => api.itemType(id) });
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState<'overview' | 'products'>('overview');
  const swipeTabs = useTabSwipe(['overview', 'products'] as const, tab, setTab);
  const update = useMutation({ mutationFn: (p: Parameters<typeof api.updateType>[1]) => api.updateType(id, p), onSuccess: () => qc.invalidateQueries() });
  const remove = useMutation({ mutationFn: () => api.deleteType(id), onSuccess: () => { qc.invalidateQueries(); nav.back(); } });
  const x = type.data;
  if (!x) return <View style={s.screen}><BackHeader title="…" />{type.isError && <View style={s.content}><Empty>{t('common.error')}</Empty></View>}</View>;
  const c = accents[typeColour(x)];
  const name = typeName(x, i18n.language);
  return (
    <View style={s.screen}>
      <BackHeader title="" crumb={name} kicker={t(x.key ? 'type.starter' : 'type.own')}
        right={<View style={{ flexDirection: 'row', gap: 6 }}><FavouriteStar on={x.favourite} onPress={() => update.mutate({ favourite: !x.favourite })} /><IconButton glyph="edit" label={t('item.edit')} onPress={() => setEditing(true)} /></View>}>
        <View style={[s.row, { alignItems: 'flex-start', gap: 14 }]}>
          <LookTile icon={typeIcon(x)} colour={c} size={88} onPress={() => setEditing(true)} label={t('item.editLook')} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', letterSpacing: -0.5 }}>{name}</Text>
            <Text style={s.muted}>{[x.category, x.form ? t(`form.${x.form}`) : null].filter(Boolean).join(' · ')}</Text>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
              <Chip>{t('type.atHome', { count: x.in_stock })}</Chip>
              <Chip>{t('type.products', { count: x.product_count })}</Chip>
              {x.hidden && <Chip tone="butter">{t('catalog.hidden')}</Chip>}
              {x.catalog_tags.map((tag) => <Pill key={tag.key} colour={c}>{catalogTagName(tag, i18n.language)}</Pill>)}
              {x.tags.map((tag) => <Pill key={tag} colour={accents.lilac}>{tag}</Pill>)}
            </View>
          </View>
        </View>
        <Segmented value={tab} onChange={setTab} style={{ marginTop: 12 }}
          options={[['overview', t('type.tabOverview')], ['products', t('type.tabProducts'), x.products.length]]} />
      </BackHeader>
      <Animated.View {...swipeTabs.handlers} style={[{ flex: 1 }, swipeTabs.style]}>
      <ScrollView contentContainerStyle={s.content}>
        {tab === 'overview' && <>
        <TypePriceRange typeId={x.id} />
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          <Check label={t('type.autoList')} value={x.auto_list} onChange={(v) => update.mutate({ auto_list: v })} />
          <View style={s.divider} />
          <View style={[s.row, { minHeight: 56, justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '500' }}>{t('type.minStock')}</Text>
              <Text style={s.muted}>{t('item.minHint')}</Text>
            </View>
            <Stepper value={x.min_stock} onMinus={() => update.mutate({ min_stock: Math.max(0, x.min_stock - 1) })} onPlus={() => update.mutate({ min_stock: x.min_stock + 1 })} />
          </View>
          <View style={s.divider} />
          <MinFill value={x.min_fill} onChange={(v) => update.mutate({ min_fill: v })} />
          <View style={s.divider} />
          <OpenedDays value={x.opened_days} onChange={(d) => update.mutate({ opened_days: d })} />
          <View style={s.divider} />
          <Repeat value={x} onChange={(v) => update.mutate(v)} />
        </Card>
        {x.products.length > 1 && (
          <Choice label={t('type.usual')} value={x.preferred_product_id} onChange={(v) => update.mutate({ preferred_product_id: v })}
            options={[[null, t('type.usualNone')], ...x.products.map((p) => [p.id, p.brand ? `${p.brand} · ${p.name}` : p.name] as [number, string])]} />
        )}
        {x.key ? (
          <Button kind="quiet" label={t(x.hidden ? 'type.show' : 'type.hide')} onPress={() => update.mutate({ hidden: !x.hidden })} />
        ) : (
          <Button kind="danger" label={t('type.delete')} onPress={() => remove.mutate()} />
        )}
        <Text style={s.muted}>{t(x.key ? 'type.hideHint' : 'type.deleteHint')}</Text>
        </>}

        {tab === 'products' && (x.products.length === 0 ? <Empty>{t('catalog.noProducts', { name })}</Empty> : (
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {x.products.map((p, n) => (
              <Pressable key={p.id} onPress={() => nav.go({ name: 'item', id: p.id })} accessibilityRole="button"
                style={[s.row, { paddingVertical: 10, borderTopWidth: n ? 1 : 0, borderColor: dark.line }]}>
                <LookTile icon={p.icon ?? typeIcon(x)} colour={accents[p.colour ?? typeColour(x)]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.text} numberOfLines={1}>{p.name}</Text>
                  <Text style={s.muted} numberOfLines={1}>{[p.brand, p.in_stock ? t('catalog.atHome', { n: p.in_stock }) : null].filter(Boolean).join(' · ')}</Text>
                </View>
                {x.preferred_product_id === p.id && <Chip tone="mint">{t('type.usual')}</Chip>}
                <Glyph name="next" size={18} color={dark.muted} />
              </Pressable>
            ))}
          </Card>
        ))}
      </ScrollView>
      </Animated.View>
      <TypeSheet type={x} open={editing} onClose={() => setEditing(false)} />
    </View>
  );
}

/** Pick the item a product belongs to, or make a new one from the search text. */
export function TypePicker({ open, onClose, onPick, initial = '' }: { open: boolean; onClose: () => void; onPick: (t: ItemType) => void; initial?: string }) {
  return (
    <Sheet open={open} onClose={onClose}>
      {open && <TypePickerBody initial={initial} onPick={(x) => { onPick(x); onClose(); }} />}
    </Sheet>
  );
}

function TypePickerBody({ initial, onPick }: { initial: string; onPick: (t: ItemType) => void }) {
  const { t, i18n } = useTranslation();
  const { height } = useWindowDimensions();
  const [q, setQ] = useState(initial);
  // All items loaded once and searched on the phone (#279): asking the server on every letter emptied the
  // list while it waited, so the sheet shrank and grew with each one.
  const all = useQuery({ queryKey: ['types', ''], queryFn: () => api.types('') });
  const shown = useMemo(() => rankSearch(all.data ?? [], q, (x) => typeLook(x, typeName(x, i18n.language) || x.name_de), 30), [all.data, q, i18n.language]);
  const create = useMutation({
    mutationFn: () => api.createType({ name_de: q.trim(), name_en: q.trim(), icon: suggestIcon(q) }),
    onSuccess: (x) => onPick(x),
  });
  return (
    <>
      <Text style={s.h2}>{t('type.pick')}</Text>
      <Field value={q} onChange={setQ} placeholder={t('type.search')} autoFocus />
      {/* A fixed height, so the sheet keeps its size whatever the search finds (#279). */}
      <SheetScroll style={{ height: pickerListHeight(height) }} keyboardShouldPersistTaps="handled">
        {shown.map((x) => (
          <Pressable key={x.id} onPress={() => onPick(x)} accessibilityRole="button" style={[s.row, { paddingVertical: 8, gap: 12 }]}>
            <LookTile icon={typeIcon(x)} colour={accents[typeColour(x)]} size={36} />
            <View style={{ flex: 1 }}>
              <Text style={s.text}>{typeName(x, i18n.language)}</Text>
              <Text style={s.muted}>{x.category}</Text>
            </View>
          </Pressable>
        ))}
        {!!q.trim() && !(all.data ?? []).some((x) => [x.name_de, x.name_en].some((n) => n.toLowerCase() === q.trim().toLowerCase())) && (
          <Pressable onPress={() => create.mutate()} accessibilityRole="button" style={[s.row, { paddingVertical: 10, gap: 12 }]}>
            <View style={{ width: 36, height: 36, borderRadius: radii.button, borderWidth: 1.5, borderStyle: 'dashed', borderColor: dark.lineStrong, alignItems: 'center', justifyContent: 'center' }}>
              <Glyph name="plus" size={18} color={accents.mint} />
            </View>
            <Text style={s.text}>{t('type.newNamed', { name: q.trim() })}</Text>
          </Pressable>
        )}
      </SheetScroll>
    </>
  );
}

/** Open Food Facts details of a product: photos, package, form, labels, ingredients, allergens, scores, nutrition. Form and labels are editable. */
export function ProductDetails({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const update = useMutation({ mutationFn: (patch: Parameters<typeof api.updateProduct>[1]) => api.updateProduct(p.id, patch), onSuccess: () => qc.invalidateQueries() });
  const shown = Object.entries(shownLabels) as [string, string][];
  const has = (key: string) => shown.some(([tag, k]) => k === key && p.labels.includes(tag));
  const toggle = (key: string) => {
    const tags = shown.filter(([, k]) => k === key).map(([tag]) => tag);
    update.mutate({ labels: has(key) ? p.labels.filter((l) => !tags.includes(l)) : [...p.labels, tags[0]] });
  };
  const clean = (tags: string[]) => tags.map((x) => x.replace(/^[a-z]{2}:/, '').replace(/-/g, ' ')).join(', ');
  const rows: [string, string][] = [
    ...(p.package_amount ? [[t('details.package'), `${p.package_amount} ${p.package_unit ?? ''}`.trim()] as [string, string]] : []),
    ...(p.allergens.length ? [[t('details.allergens'), clean(p.allergens)] as [string, string]] : []),
    ...(p.traces.length ? [[t('details.traces'), clean(p.traces)] as [string, string]] : []),
    ...(p.nutriscore ? [[t('details.nutriscore'), p.nutriscore.toUpperCase()] as [string, string]] : []),
    ...(p.nova ? [[t('details.nova'), String(p.nova)] as [string, string]] : []),
    ...(p.storage ? [[t('details.storage'), p.storage] as [string, string]] : []),
  ];
  const x = p.details;
  const more: [string, string | null][] = [
    [t('details.genericName'), x.generic_name],
    [t('details.brands'), x.brands.length > 1 ? x.brands.join(', ') : null],
    [t('details.brandOwner'), x.brand_owner],
    [t('details.serving'), x.serving_size],
    [t('details.origins'), x.origins],
    [t('details.ecoscore'), x.ecoscore ? x.ecoscore.toUpperCase() : null],
  ];
  rows.unshift(...more.filter((r): r is [string, string] => !!r[1]));
  const otherLabels = p.labels.filter((l) => !(l in shownLabels));
  const photos = ([['front', x.image_front], ['ingredients', x.image_ingredients], ['nutrition', x.image_nutrition]] as const)
    .filter((ph): ph is readonly ['front' | 'ingredients' | 'nutrition', string] => !!ph[1]);
  const nutrients = ['energy_kcal', 'fat', 'saturated_fat', 'carbohydrates', 'sugars', 'fiber', 'proteins', 'salt'].filter((k) => p.nutrition[k] !== undefined);
  return (
    <>
      <SectionTitle>{t('details.title')}</SectionTitle>
      <Card style={{ gap: 12 }}>
        {photos.length > 0 && (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, color: dark.muted }}>{t('details.photos')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {photos.map(([kind, uri]) => (
                <View key={kind} style={{ gap: 4 }}>
                  <Image source={{ uri }} resizeMode="contain" accessibilityLabel={t(`details.photo.${kind}`)}
                    style={{ width: 132, height: 132, borderRadius: radii.button, backgroundColor: dark.ground }} />
                  <Text style={[s.muted, { fontSize: 12 }]}>{t(`details.photo.${kind}`)}</Text>
                </View>
              ))}
            </ScrollView>
          </View>
        )}
        <Choice label={t('type.form')} value={p.form} onChange={(v) => update.mutate({ form: v })}
          options={[[null, t('form.none')], ...formNames.map((f) => [f, t(`form.${f}`)] as [string, string])]} />
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 12, color: dark.muted }}>{t('details.labels')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {[...new Set(shown.map(([, k]) => k))].map((k) => (
              <Pressable key={k} onPress={() => toggle(k)} accessibilityRole="checkbox" accessibilityState={{ checked: has(k) }}
                style={{ height: 34, paddingHorizontal: 12, borderRadius: radii.chip, justifyContent: 'center', backgroundColor: has(k) ? dark.text : dark.ground, borderWidth: 1, borderColor: has(k) ? dark.text : dark.lineStrong }}>
                <Text style={{ color: has(k) ? dark.ink : dark.text, fontWeight: '600', fontSize: 13 }}>{t(`label.${k}`)}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {otherLabels.length > 0 && (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 12, color: dark.muted }}>{t('details.otherLabels')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {otherLabels.map((l) => { const n = clean([l]); return <Chip key={l}>{n.charAt(0).toUpperCase() + n.slice(1)}</Chip>; })}
            </View>
          </View>
        )}
        {rows.map(([k, v]) => (
          <View key={k} style={[s.row, { justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }]}>
            <Text style={{ fontSize: 14, fontWeight: '500' }}>{k}</Text>
            <Text style={[s.muted, { flex: 1, textAlign: 'right', fontSize: 14 }]}>{v}</Text>
          </View>
        ))}
        <Ingredients product={p} />
        {nutrients.length > 0 && (
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 12, color: dark.muted }}>{t('details.nutrition')}</Text>
            {nutrients.map((k) => (
              <View key={k} style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={{ fontSize: 14, color: k === 'saturated_fat' || k === 'sugars' ? dark.muted : dark.text, paddingLeft: k === 'saturated_fat' || k === 'sugars' ? 12 : 0 }}>{t(`details.${k}`)}</Text>
                <Text style={{ fontSize: 14, fontVariant: ['tabular-nums'] }}>{`${p.nutrition[k]}${k === 'energy_kcal' ? '' : ' g'}`}</Text>
              </View>
            ))}
          </View>
        )}
        <SoldAt product={p} />
        {p.source === 'off' && <Text style={[s.muted, { fontSize: 12 }]}>{t('details.source')}</Text>}
        {photos.length > 0 && <Text style={[s.muted, { fontSize: 12 }]}>{t('details.photoSource')}</Text>}
        <ShareOff product={p} />
      </Card>
    </>
  );
}
