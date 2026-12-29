export function InstallmentConceptBadge({ receipt = false, settled = false }: { receipt?: boolean; settled?: boolean }) {
  return <span className={`installment-concept-badge${receipt ? " installment-concept-badge--receipt" : ""}`}>
    <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none"><path d="M12.8 3.2a4.2 4.2 0 0 0-5.4 5.4l-4 4a2.1 2.1 0 0 0 3 3l4-4a4.2 4.2 0 0 0 5.4-5.4l-2.5 2.5-2-2 2.5-2.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>
    {settled ? "Piezas saldadas" : "Pagando piezas"}
  </span>;
}
