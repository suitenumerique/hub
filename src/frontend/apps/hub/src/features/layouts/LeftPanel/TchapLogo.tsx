import clsx from "clsx";

type TchapLogoProps = {
  size?: "medium" | "large";
};

export const TchapLogo = ({ size = "medium" }: TchapLogoProps) => (
  <span
    className={clsx("hub__tchap-logo", {
      "hub__tchap-logo--large": size === "large",
    })}
    role="img"
    aria-label="Tchap Lab"
  />
);

/** The Tchap Lab mark alone, as a decoration: size it with `className`. */
export const TchapLogoMark = ({ className }: { className?: string }) => (
  <span
    className={clsx("hub__tchap-logo-mark", className)}
    aria-hidden="true"
  />
);
