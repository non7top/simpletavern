# Command scripts

A line that starts with a slash command can branch and loop. It works wherever a command line does: the message box, shortcut badges and quick replies.

```
/setvar n 0 | /while {{getvar::n}} < 3 {:
  /echo round {{incvar::n}}
:}
```

```
/gen Is it night? Answer yes or no. | /if {{pipe}} contains yes {: /nar Night falls. :} else {: /echo still day :}
```

```
/times 2 {: /trigger :}
```

- `/if condition {: commands :}`, optionally followed by `else {: commands :}`.
- `/while condition {: commands :}`.
- `/times N {: commands :}`.

A block holds commands joined with `|`, over as many lines as you like. A newline alone does not separate commands. Blocks nest up to 10 deep. `{:` and `:}` have this meaning only for the three commands above, so do not write them as text inside a block.

A condition is one value, which holds unless it is empty, `0` or `false`, or two values around `==`, `!=`, `<`, `<=`, `>`, `>=` or `contains`. It may start with `not`. Leave spaces around the operator and put quotes around a value with spaces. Macros such as `{{getvar::name}}` and `{{pipe}}` are expanded in each value on its own, so their text is never read as an operator. `<`, `<=`, `>` and `>=` need two numbers; `contains` and text comparison mind the case.

The first command in a block gets the piped result from before the block, and the last one that ran passes its result on.

Limits:

- A line runs at most 100 loop rounds in total, all loops together, then ends with an error.
- A text that grows over 200000 characters ends the line.
- Stop ends the line.
- A line with a syntax error or an unknown command runs nothing. After a later error, what already ran stays.
- A script can only run the slash commands.
