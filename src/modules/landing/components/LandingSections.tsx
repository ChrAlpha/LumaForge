import {
  AlertTriangle,
  ArrowRight,
  Check,
  Download,
  ImageUp,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { useI18n } from '~/lib/i18n'
import {
  COMPILE_TARGET_COPY,
  COMPILE_VERDICT_COPY,
  MODEL_COPY,
  SHORTFALL_COPY,
} from '~/modules/raw-processor/services/look/compile-facts'
import { shortDigest } from '~/modules/raw-processor/services/look/look-page-facts'

import type { Verb } from '../content'
import {
  COMPILED_TARGETS,
  countMoreFormats,
  formatStepIndex,
  GUARANTEES,
  LAB_MOBILE_MEDIA,
  LAB_MOBILE_SRC,
  LAB_SESSION,
  LAB_SRC,
  LANDING_LOOK,
  PIPELINE_STEPS,
  REPRODUCTION_COPY,
  VERBS,
} from '../content'

function IngestArtifact() {
  const { t } = useI18n()
  const rows: [string, ReactNode][] = [
    [
      t('raw.look.source'),
      t('landing.look.recipeSource', {
        filename: LANDING_LOOK.source.filename,
        count: LANDING_LOOK.controlPoints.length,
      }),
    ],
    [t('raw.lutContract.inputTab'), LANDING_LOOK.input],
    [t('raw.lutContract.outputTab'), LANDING_LOOK.output],
    [
      t('raw.look.renditions'),
      t(LANDING_LOOK.hdrRendition ? 'raw.look.sdrHdr' : 'raw.look.sdrOnly'),
    ],
    [
      t('raw.look.identity'),
      <span
        key="identity"
        className="lf-digest"
        title={LANDING_LOOK.lookSha256}
      >
        {shortDigest(LANDING_LOOK.lookSha256)}
      </span>,
    ],
  ]

  return (
    <div className="lf-look-sheet">
      <div className="lf-look-sheet-head">
        <p className="lf-look-title">{LANDING_LOOK.title}</p>
        <a
          href={LANDING_LOOK.recipeSrc}
          download={LANDING_LOOK.source.filename}
          className="lf-source-link"
        >
          <Download aria-hidden="true" size={15} strokeWidth={1.9} />
          {t('landing.look.download')}
        </a>
      </div>
      {/* The source row says how many points; the swatches show them. */}
      <ul className="lf-recipe-points" aria-hidden="true">
        {LANDING_LOOK.controlPoints.map(({ source, target }) => (
          <li key={source.join(' ')}>
            <span style={{ background: `color(srgb ${source.join(' ')})` }} />
            <ArrowRight aria-hidden="true" size={13} strokeWidth={1.9} />
            <span style={{ background: `color(srgb ${target.join(' ')})` }} />
          </li>
        ))}
      </ul>
      <dl>
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function ApplyArtifact() {
  const { t } = useI18n()

  return (
    <>
      <ol className="lf-contract-rail" aria-label={t('landing.pipelineAria')}>
        {PIPELINE_STEPS.map(([step, role], index) => (
          <li key={step} data-contract-role={role}>
            <span>{formatStepIndex(index)}</span>
            <p>{t(step)}</p>
          </li>
        ))}
      </ol>
      <figure className="lf-lab-figure">
        <picture className="lf-lab-image-wrap">
          <source
            media={LAB_MOBILE_MEDIA}
            srcSet={LAB_MOBILE_SRC}
            width={720}
            height={900}
          />
          <img
            src={LAB_SRC}
            width={LAB_SESSION.width}
            height={LAB_SESSION.height}
            alt={t('landing.lab.alt', { title: LANDING_LOOK.title })}
            loading="lazy"
            decoding="async"
          />
        </picture>
        <figcaption>
          <span>{t('landing.lab.caption', { title: LANDING_LOOK.title })}</span>
          <span className="lf-photo-facts">
            {LAB_SESSION.browser} · {LAB_SESSION.width} × {LAB_SESSION.height}
          </span>
        </figcaption>
      </figure>
    </>
  )
}

function CompileArtifact() {
  const { t } = useI18n()

  return (
    <ul className="lf-target-list">
      {COMPILED_TARGETS.map((target) => {
        const accepted =
          target.verdict === 'exact' || target.verdict === 'close'
        return (
          <li key={target.id} data-compile-verdict={target.verdict}>
            <p className="lf-target-name">
              <strong>{t(COMPILE_TARGET_COPY[target.id])}</strong>
              <span className="lf-digest">{target.filename}</span>
            </p>
            <p className="lf-target-verdict">
              <strong>
                {accepted ? (
                  <Check aria-hidden="true" size={15} strokeWidth={2.2} />
                ) : (
                  <AlertTriangle aria-hidden="true" size={15} strokeWidth={2} />
                )}
                {t(COMPILE_VERDICT_COPY[target.verdict])}
              </strong>
              <span className="lf-stats">
                {t('raw.look.compile.stats', {
                  p50: target.p50.toFixed(2),
                  p95: target.p95.toFixed(2),
                })}
              </span>
              <span>{t(MODEL_COPY[target.model])}</span>
            </p>
            {target.shortfalls.map(({ gate, value, limit }) => (
              <p key={gate} className="lf-target-note">
                {t(SHORTFALL_COPY[gate], {
                  value: value.toFixed(2),
                  limit: limit.toFixed(2),
                })}
              </p>
            ))}
          </li>
        )
      })}
    </ul>
  )
}

function VerifyArtifact() {
  const { t } = useI18n()

  return (
    <div className="lf-verify">
      <ul className="lf-target-list">
        {COMPILED_TARGETS.map((target) => (
          <li key={target.id}>
            <p className="lf-target-name">
              <span className="lf-digest">{target.filename}</span>
            </p>
            <p className="lf-target-verdict">
              <strong>
                <Check aria-hidden="true" size={15} strokeWidth={2.2} />
                {t(REPRODUCTION_COPY[target.reproduction])}
              </strong>
            </p>
          </li>
        ))}
      </ul>
      <p className="lf-verify-parity">{t('landing.verify.parity')}</p>
    </div>
  )
}

const ARTIFACTS: Record<Verb, () => ReactNode> = {
  ingest: IngestArtifact,
  apply: ApplyArtifact,
  compile: CompileArtifact,
  verify: VerifyArtifact,
}

export function VerbsSection() {
  const { t } = useI18n()

  return (
    <section className="lf-verbs" aria-labelledby="lf-verbs-title">
      <header className="lf-section-intro">
        <h2 id="lf-verbs-title">{t('landing.verbs.title')}</h2>
        <p>{t('landing.verbs.intro', { title: LANDING_LOOK.title })}</p>
      </header>
      <ol className="lf-verb-list">
        {VERBS.map(([verb, name, text], index) => {
          const Artifact = ARTIFACTS[verb]
          return (
            <li key={verb} className="lf-verb" data-verb={verb}>
              <div className="lf-verb-copy">
                <span className="lf-step-index">{formatStepIndex(index)}</span>
                <h3>{t(name)}</h3>
                <p>{t(text)}</p>
                {verb === 'apply' && (
                  <p className="lf-verb-note">
                    {t('landing.formats', { more: countMoreFormats() })}
                  </p>
                )}
              </div>
              <Artifact />
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export function LedgerSection() {
  const { t } = useI18n()

  return (
    <section className="lf-ledger" aria-label={t('landing.trustAria')}>
      <dl>
        {GUARANTEES.map(([title, text]) => (
          <div key={title}>
            <dt>{t(title)}</dt>
            <dd>{t(text)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function FinalSection() {
  const { t } = useI18n()

  return (
    <section className="lf-final" aria-labelledby="lf-final-title">
      <div>
        <h2 id="lf-final-title">{t('landing.final.title')}</h2>
        <p>{t('landing.final.copy', { title: LANDING_LOOK.title })}</p>
      </div>
      <Link to="/raw" className="lf-button lf-button-primary">
        <ImageUp aria-hidden="true" size={17} strokeWidth={2} />
        {t('landing.final.cta')}
      </Link>
    </section>
  )
}
