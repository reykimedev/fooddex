import { accents, ApiError, type Product } from '@fooddex/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Header } from '../App';
import { Icon } from '../components/Icon';

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };

/** Scan with the camera where the browser can (Chrome on Android), or type the barcode. */
export function ScanPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [missing, setMissing] = useState(false);
  const [placeId, setPlaceId] = useState<number | undefined>();
  const [qty, setQty] = useState(1);
  const [expires, setExpires] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const video = useRef<HTMLVideoElement>(null);

  const lookup = useMutation({
    mutationFn: (c: string) => api.byBarcode(c),
    onSuccess: (p) => { setProduct(p); setMissing(false); },
    onError: (e) => { if (e instanceof ApiError && e.status === 404) { setProduct(null); setMissing(true); } },
  });
  const create = useMutation({
    mutationFn: (name: string) => api.createProduct({ name, barcode: code }),
    onSuccess: (p) => { setProduct(p); setMissing(false); },
  });
  const add = useMutation({
    mutationFn: () => api.addStock({ product_id: product!.id, place_id: placeId ?? places.data![0].id, quantity: qty, expires_on: expires || null }),
    onSuccess: (s) => {
      setDone(`${s.product_name} → ${s.place_name}`);
      setProduct(null); setCode(''); setQty(1); setExpires('');
      qc.invalidateQueries();
    },
  });

  useEffect(() => {
    const BD = (window as unknown as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector;
    if (!BD || !navigator.mediaDevices) return;
    let stream: MediaStream | undefined;
    let stop = false;
    const detector = new BD({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code'] });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(async (s) => {
      stream = s;
      if (!video.current) return;
      video.current.srcObject = s;
      await video.current.play();
      while (!stop) {
        const found = await detector.detect(video.current).catch(() => []);
        const value = found[0]?.rawValue;
        if (value && /^\d{8,14}$/.test(value)) { setCode(value); lookup.mutate(value); await new Promise((r) => setTimeout(r, 2000)); }
        await new Promise((r) => setTimeout(r, 300));
      }
    }).catch(() => undefined);
    return () => { stop = true; stream?.getTracks().forEach((tr) => tr.stop()); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: FormEvent) => { e.preventDefault(); if (/^\d{8,14}$/.test(code)) lookup.mutate(code); };

  return (
    <>
      <Header><h1 className="fdx-title">{t('nav.scan')}</h1></Header>
      <main className="fdx-content">
        <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 12, background: '#171815', aspectRatio: '16 / 10', objectFit: 'cover', border: `3px solid ${accents.mint}` }} />
        {done && <div className="fdx-toast" role="status">{done}</div>}
        <form className="fdx-add" onSubmit={submit}>
          <div className="fdx-add-row">
            <input className="fdx-input" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="EAN" aria-label="Barcode" />
            <button type="submit" className="fdx-primary" disabled={code.length < 8}>OK</button>
          </div>
        </form>
        {missing && <NewProduct onCreate={(n) => create.mutate(n)} />}
        {product && (
          <section className="fdx-add">
            <div className="fdx-row" style={{ borderTop: 0 }}>
              <span className="fdx-row-icon" style={{ color: accents.mint }}><Icon name={product.icon} size={21} /></span>
              <span className="fdx-row-text"><b>{product.name}</b><span>{product.brand ?? product.category} · {product.in_stock} {t('home.items')}</span></span>
            </div>
            <div className="fdx-add-row">
              <select className="fdx-input" value={placeId ?? places.data?.[0]?.id} onChange={(e) => setPlaceId(Number(e.target.value))} aria-label={t('home.placesTitle')}>
                {places.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input className="fdx-input" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} aria-label="Best before" />
            </div>
            <div className="fdx-add-row">
              <button type="button" className="fdx-row-action" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="One less">−</button>
              <span style={{ alignSelf: 'center', minWidth: 24, textAlign: 'center', fontWeight: 700 }}>{qty}</span>
              <button type="button" className="fdx-row-action" onClick={() => setQty(qty + 1)} aria-label="One more">+</button>
              <button type="button" className="fdx-primary" style={{ flexGrow: 1 }} disabled={!places.data?.length || add.isPending} onClick={() => add.mutate()}>
                {t('list.add')}
              </button>
            </div>
          </section>
        )}
      </main>
    </>
  );
}

function NewProduct({ onCreate }: { onCreate: (name: string) => void }) {
  const [name, setName] = useState('');
  return (
    <form className="fdx-add" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onCreate(name.trim()); }}>
      <span className="fdx-sub">Unknown barcode. What is it?</span>
      <div className="fdx-add-row">
        <input className="fdx-input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Product name" autoFocus />
        <button type="submit" className="fdx-primary" disabled={!name.trim()}>OK</button>
      </div>
    </form>
  );
}
