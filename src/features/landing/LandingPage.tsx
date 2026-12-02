import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

type LandingPageProps = {
  onOpenWorkspace: () => void
  onOpenOverview: () => void
}

function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  const elementRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = elementRef.current
    if (!element || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      element?.classList.add('is-visible')
      return
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        element.classList.add('is-visible')
        observer.disconnect()
      }
    }, { threshold: 0.12 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return <div ref={elementRef} className={`reveal ${className}`}>{children}</div>
}

export function LandingPage({ onOpenWorkspace, onOpenOverview }: LandingPageProps) {
  return (
    <div className="landing-page">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="hero-copy">
          <p className="eyebrow"><span className="eyebrow-line" /> IMAGE ANNOTATION WORKSPACE</p>
          <h1 id="landing-title" aria-label="Bring every detail into focus">Bring every detail<br /><em>into focus.</em></h1>
          <p className="hero-description">A precise, calm workspace for turning complex images into clear, usable annotations.</p>
          <div className="hero-actions">
            <button className="button-primary button-large" type="button" onClick={onOpenWorkspace}>Open annotation studio <span aria-hidden="true">↗</span></button>
            <button className="button-secondary button-large" type="button" onClick={onOpenOverview}>View workspace overview <span aria-hidden="true">→</span></button>
          </div>
          <div className="hero-proof"><span className="proof-dot" /> Local-first by design <span className="proof-separator">·</span> Your images stay in this browser</div>
        </div>
        <div className="hero-art-wrap" aria-label="Illustration of a selected defect inside an annotation canvas" role="img">
          <div className="hero-orbit hero-orbit-one" />
          <div className="hero-orbit hero-orbit-two" />
          <div className="hero-art-shadow" />
          <div className="hero-art-card">
            <div className="hero-art-top"><span><i /> panel-04.jpg</span><span>2048 × 1536</span></div>
            <div className="hero-material">
              <div className="material-ridge ridge-one" /><div className="material-ridge ridge-two" /><div className="material-ridge ridge-three" />
              <div className="material-scratch scratch-one" /><div className="material-scratch scratch-two" />
              <div className="annotation-frame frame-one"><span>SCRATCH</span><b /><b /><b /><b /></div>
              <div className="annotation-frame frame-two"><span>CRACK</span><b /><b /><b /><b /></div>
              <div className="annotation-frame frame-three"><span>DEFECT</span><b /><b /><b /><b /></div>
              <div className="hero-crosshair" />
            </div>
            <div className="hero-art-bottom"><span><i className="legend-scratch" /> Scratch <i className="legend-crack" /> Crack <i className="legend-defect" /> Defect</span><span>3 regions</span></div>
          </div>
          <div className="floating-note note-top"><span className="note-icon">⌗</span><span><strong>Source pixel precision</strong><small>Coordinates stay true at any zoom</small></span></div>
          <div className="floating-note note-bottom"><span className="note-check">✓</span><span><strong>Saved on this device</strong><small>Local session recovery is ready</small></span></div>
        </div>
        <a className="scroll-cue" href="#workflow"><span /> Scroll to explore</a>
      </section>

      <Reveal>
        <section className="landing-intro" id="workflow" aria-labelledby="workflow-title">
          <div><p className="eyebrow">A WORKFLOW BUILT AROUND THE IMAGE</p><h2 id="workflow-title">Clear tools.<br /><em>Confident decisions.</em></h2></div>
          <p>Keep the image at the center. Draw bounding boxes in source pixels, organize regions by class, and return to your work from the same browser.</p>
        </section>
      </Reveal>

      <section className="landing-feature-grid" aria-label="Annotation workflow principles">
        <Reveal className="feature-card feature-card-canvas"><div className="feature-number">01 / INSPECT</div><div className="feature-diagram inspect-diagram"><span /><span /><i /></div><h3>Stay close to the source</h3><p>Zoom and pan around the image while annotations keep their original pixel coordinates.</p></Reveal>
        <Reveal className="feature-card feature-card-labels"><div className="feature-number">02 / CLASSIFY</div><div className="feature-diagram label-diagram"><span>Scratch</span><span>Crack</span><span>Defect</span></div><h3>Make every region legible</h3><p>Choose a clear label, see the geometry, and keep the class visible in the annotation list.</p></Reveal>
        <Reveal className="feature-card feature-card-local"><div className="feature-number">03 / CONTINUE</div><div className="feature-diagram local-diagram"><span>IMAGE</span><b>↔</b><span>SESSION</span><i>IndexedDB · this browser</i></div><h3>Pick up where you left off</h3><p>Your active image and edits are saved locally. Export a JSON copy whenever you need one.</p></Reveal>
      </section>

      <Reveal>
        <section className="landing-cta"><div><p className="eyebrow">READY WHEN YOU ARE</p><h2>Make the next detail count.</h2></div><button className="button-primary button-large" type="button" onClick={onOpenWorkspace}>Open annotation studio <span aria-hidden="true">↗</span></button></section>
      </Reveal>
      <footer className="landing-footer"><span>Image Annotation Studio</span><span>Precise by design · Local by default</span></footer>
    </div>
  )
}
