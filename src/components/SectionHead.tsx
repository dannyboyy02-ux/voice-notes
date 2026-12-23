/** The name of a panel, underlined in ochre, with how much is in it (or what can be done with it) at the right. */
export default function SectionHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="head"><h2>{title}</h2>{typeof children === "string" || typeof children === "number" ? <span className="count">{children}</span> : children}</div>;
}
