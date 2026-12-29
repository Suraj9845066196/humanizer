const P: Record<string, any> = {
  undo: <path d="M8 5 4 9l4 4M4 9h9a4 4 0 0 1 0 8h-3" />, redo: <path d="m14 5 4 4-4 4M18 9H9a4 4 0 0 0 0 8h3" />,
  bold: <path strokeWidth="2.4" d="M7 4.5h5a3 3 0 0 1 0 6H7zm0 6h6a3.3 3.3 0 0 1 0 6.7H7z" />, italic: <path d="M10 4.5h5M7 17.5h5M13 4.5l-3.5 13" />, underline: <path d="M7 4v6.5a4 4 0 0 0 8 0V4M6 18.5h10" />, strike: <path d="M4 11h14M15 6.5C14 4.8 8 4 8 7.6c0 1.4 1 2.4 3 3.4m-4 4c1.4 3 8.5 2.8 8.500-.8" />,
  link: <path d="M9.500 12.500a3.500 3.500 0 0 0 5 0l2.500-2.500a3.500 3.500 0 0 0-5-5l-1 1m1.500 3.500a3.500 3.500 0 0 0-5 0L5 12a3.500 3.500 0 0 0 5 5l1-1" />,
  ul: <path d="M9 6h9M9 11h9M9 16h9M4.500 6h.01M4.500 11h.01M4.500 16h.01" />, ol: <path d="M10 6h8M10 11h8M10 16h8M4 5l1.500-1v4M4 14h2l-2 3h2.200" />, clear: <path d="M5 5h11M10.500 5 9 13M13 14l5 5M18 14l-5 5" />,
  copy: <path d="M8 8h9v10H8zM5 14V4h9" />, trash: <path d="M4 6h14M9 6V4h4v2M6 6l1 12h8l1-12" />, open: <path d="M4 17V5h5l2 2h7v10zM11 14.500v-4m-2 1.800 2-2 2 2" />, down: <path d="M11 4v9m-3.500-3.500L11 13l3.500-3.500M5 17h12" />, sliders: <path d="M4 7h7m4 0h3M4 15h3m4 0h7M13 5v4M9 13v4" />, close: <path d="m6 6 10 10M16 6 6 16" />,
  sun: <path d="M11 8a3 3 0 1 0 0 6 3 3 0 0 0 0-6M11 3v1.500M11 17.500V19M3 11h1.500M17.500 11H19M5.500 5.500l1 1M15.500 15.500l1 1M16.500 5.500l-1 1M6.500 15.500l-1 1" />, moon: <path d="M17.500 13A7 7 0 0 1 9 4.500a7 7 0 1 0 8.500 8.500" />, again: <path d="M17 7a7 7 0 1 0 1 5M17 3v4h-4" />, lock: <path d="M6 10h10v8H6zM8 10V7.500a3 3 0 0 1 6 0V10" />,
};
export const Icon = ({ n }: { n: string }) => <svg viewBox="0 0 22 22" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{P[n]}</svg>;
