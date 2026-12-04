import { ArrowUpRight, ImageUp } from 'lucide-react'
import { Link } from 'react-router'

import { useI18n } from '~/lib/i18n'

import {
  HERO_TITLE_PHRASES,
  LANDING_LOOK,
  REFERENCE_FRAME,
  REFERENCE_RENDERS,
  SOURCE_URL,
} from '../content'
import { PhotoCompare } from './PhotoCompare'

export function LandingHero() {
  const { locale, t } = useI18n()
  const withoutTag = t('raw.reference.withoutLook')
  const withTag = LANDING_LOOK.title

  return (
    <section className="lf-hero" aria-labelledby="lf-hero-title">
      <div className="lf-hero-copy-column">
        <p className="lf-kicker">{t('landing.kicker')}</p>
        <h1 id="lf-hero-title" aria-label={t('landing.heroTitle')}>
          {locale === 'zh-CN' ? (
            <span className="lf-hero-title-phrases">
              {HERO_TITLE_PHRASES.map((phrase) => (
                <span key={phrase}>{t(phrase)}</span>
              ))}
            </span>
          ) : (
            t('landing.heroTitle')
          )}
        </h1>
        <p className="lf-hero-copy">{t('landing.heroCopy')}</p>
        <div className="lf-hero-actions">
          <Link to="/raw" className="lf-button lf-button-primary">
            <ImageUp aria-hidden="true" size={17} strokeWidth={2} />
            {t('landing.openRawLab')}
          </Link>
          <a
            href={SOURCE_URL}
            target="_blank"
            rel="noreferrer"
            className="lf-source-link"
          >
            {t('landing.viewSource')}
            <ArrowUpRight aria-hidden="true" size={15} strokeWidth={1.9} />
          </a>
        </div>
      </div>

      <figure className="lf-hero-figure">
        <div
          className="lf-photo-stage"
          style={{
            aspectRatio: `${REFERENCE_FRAME.width} / ${REFERENCE_FRAME.height}`,
          }}
        >
          <PhotoCompare
            beforeSrc={REFERENCE_RENDERS.without}
            afterSrc={REFERENCE_RENDERS.with}
            width={REFERENCE_FRAME.width}
            height={REFERENCE_FRAME.height}
            label={t('raw.reference.sliderAria', { name: LANDING_LOOK.title })}
            beforeTag={withoutTag}
            afterTag={withTag}
            valueText={(beforePercent, afterPercent) =>
              `${beforePercent}% ${withoutTag}, ${afterPercent}% ${withTag}`
            }
          />
        </div>
        <figcaption className="lf-photo-caption">
          <span>
            {t('raw.reference.caption', {
              device: REFERENCE_FRAME.device,
              host: new URL(REFERENCE_FRAME.url).host,
            })}
          </span>
          <span>
            {t('landing.compare.caption', {
              width: REFERENCE_FRAME.width,
              height: REFERENCE_FRAME.height,
            })}
          </span>
        </figcaption>
      </figure>
    </section>
  )
}
