export function Brand({ mode }: { mode: '2D' | '3D' }) {
  return (
    <div className="brand">
      <svg viewBox="0 0 40 32" aria-hidden="true">
        <path d="M1 27 17 4H25L9 27Zm12 0L27 7 30 14 21 27Zm12 0 7-10 5 10Z" fill="currentColor" />
      </svg>
      AeroLattice
      <nav aria-label="Workspace">
        {(['2D', '3D'] as const).map((v) => (
          <a
            key={v}
            href={'#' + v.toLowerCase()}
            aria-current={mode === v ? 'page' : undefined}
            title={'Open ' + v + ' workspace'}
          >
            {v}
          </a>
        ))}
      </nav>
    </div>
  );
}
