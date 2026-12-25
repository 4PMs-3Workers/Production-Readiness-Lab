"""Reviewed, separately invoked demo reset; never called by seed or application startup."""

from app.demo.reset_command import main

if __name__ == "__main__":
    raise SystemExit(main())
