// The small bordered or filled text button used across the editor panels.
export default function Btn({ className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className={`rounded-md px-2.5 py-1 hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${className}`} />;
}
