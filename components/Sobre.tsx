import type { SiteConteudo } from '@/lib/siteConteudo'
import { waLink, WA_MESSAGES } from '@/lib/whatsapp'

export default function Sobre({ c }: { c: SiteConteudo['sobre'] }) {
  return (
    <section id="sobre" style={{ background: 'var(--bg2)', borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
      <div style={{ maxWidth: 1100, margin: '0 auto', padding: '3.5rem 1.25rem' }}>
        <div style={{ maxWidth: 720, margin: '0 auto', textAlign: 'center' }}>
          {/* Texto */}
          <div>
            <span style={{
              fontSize: 12, fontWeight: 800, color: 'var(--accent2)', letterSpacing: '2px',
              textTransform: 'uppercase' as const,
            }}>
              {c.etiqueta}
            </span>
            <h2 style={{ fontSize: 36, color: 'var(--text)', margin: '0.5rem 0 1.5rem' }}>
              {c.nome}
            </h2>

            <div style={{ display: 'grid', gap: 16, fontSize: 15, lineHeight: 1.75, color: 'var(--text2)' }}>
              {c.paragrafos.filter(t => t.trim()).map((t, i) => <p key={i}>{t}</p>)}
            </div>

            <a
              href={waLink(WA_MESSAGES.comoSaoAulas)}
              target="_blank" rel="noopener noreferrer"
              style={{
                display: 'inline-block', marginTop: 24, background: 'transparent', border: '1px solid var(--accent)',
                color: 'var(--accent)', fontWeight: 800, fontSize: 13, padding: '12px 24px', borderRadius: 4,
                textDecoration: 'none', letterSpacing: '0.5px',
              }}
            >
              {c.botao}
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}
