# Contributing

Thank you for helping. Before you open a pull request, read [AGENTS.md](AGENTS.md) for the layout,
the commands and the rules, and run the checks it lists (CI runs the same).

## License of contributions

vie-stack is dual licensed: the [AGPL-3.0](LICENSE) for everyone, and a
[commercial license](COMMERCIAL-LICENSE.md) for those who cannot meet the AGPL-3.0's terms. Dual
licensing only works if vie-stack may license every line of the code both ways, so by contributing:

1. You license your contribution under the AGPL-3.0-only.
2. You grant vie-stack (the copyright holder of the project) a perpetual, worldwide, non-exclusive,
   royalty-free, irrevocable license to use, change, sublicense and distribute your contribution
   under other licenses too, including commercial ones.
3. You confirm the contribution is your own work, or that you have the right to give these
   licenses for it, and that it does not include code under a license that forbids them.

You keep the copyright of your contribution.

## Sign-off

Agree to the terms above by adding this line to each of your commits (`git commit -s` adds it):

```text
Signed-off-by: Your Name <you@example.com>
```

A pull request whose commits are not signed off is not merged.

## New packages

Every package uses `"license": "AGPL-3.0-only"` in its `package.json` and has a copy of the root
`LICENSE` in its folder; `pnpm license:check` (run in CI) fails otherwise.
