export default function MenuSeparator() {
  return (
    <>
      {/* Visual separator */}
      <div
        className="mx-1 h-5 w-px bg-current opacity-20 self-center text-foreground"
        aria-hidden="true"
      />
    </>
  );
}
