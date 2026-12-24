import { describe, expect, it } from 'vitest'
import { cn, mergeClasses } from './utils'

// Expected values were produced by tailwind-merge 3.7.1 (`twMerge(clsx(…))`) on 6 Dec 2026, before
// it was removed (decision 0039), and frozen here. REAL_CALL_SITES are cn() inputs captured while
// the web test suite rendered the app: cva base + variant + the caller's className.
const REAL_CALL_SITES: [string, string, string][] = [
  [
    'Skeleton, rounded override',
    'block animate-pulse rounded-md bg-muted motion-reduce:animate-none h-10 w-full rounded-[10px]',
    'block animate-pulse bg-muted motion-reduce:animate-none h-10 w-full rounded-[10px]',
  ],
  [
    'FieldGroup, gap override',
    'col-start-2 grid justify-items-start gap-1 gap-2',
    'col-start-2 grid justify-items-start gap-2',
  ],
  [
    'Dialog content, wider max-w',
    'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-24 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-[460px] -translate-x-1/2 overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl outline-none duration-200 data-[state=closed]:animate-out data-[state=open]:animate-in max-w-[560px]',
    'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-24 left-1/2 z-50 grid w-[calc(100%-2rem)] -translate-x-1/2 overflow-hidden rounded-xl bg-card text-card-foreground shadow-2xl outline-none duration-200 data-[state=closed]:animate-out data-[state=open]:animate-in max-w-[560px]',
  ],
  [
    'Sheet right, caller width',
    'fixed z-50 flex flex-col bg-card text-card-foreground shadow-2xl outline-none duration-200 data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right inset-y-0 right-0 h-dvh w-[min(90vw,380px)] border-l w-full gap-0 max-sm:border-l-0 max-sm:shadow-none sm:w-[min(100vw,640px)]',
    'fixed z-50 flex flex-col bg-card text-card-foreground shadow-2xl outline-none duration-200 data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right inset-y-0 right-0 h-dvh border-l w-full gap-0 max-sm:border-l-0 max-sm:shadow-none sm:w-[min(100vw,640px)]',
  ],
  [
    'EmptyState inside a card, border-0',
    'flex flex-col items-center gap-4 rounded-[10px] border bg-card px-6 py-12 text-center sm:py-16 border-0',
    'flex flex-col items-center gap-4 rounded-[10px] bg-card px-6 py-12 text-center sm:py-16 border-0',
  ],
  [
    'Input in a flex row',
    'flex h-12 w-full min-w-0 rounded-md border border-input bg-card px-3 text-base text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted-foreground hover:border-input-hover md:h-10 md:text-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60 read-only:bg-muted aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/25 file:border-0 file:bg-transparent file:font-medium file:text-sm min-w-0 flex-1 tabular-nums',
    'flex h-12 w-full rounded-md border border-input bg-card px-3 text-base text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted-foreground hover:border-input-hover md:h-10 md:text-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60 read-only:bg-muted aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/25 file:border-0 file:bg-transparent file:font-medium file:text-sm min-w-0 flex-1 tabular-nums',
  ],
  [
    'Label, leading override',
    'flex select-none items-center gap-1.5 font-semibold text-muted-foreground text-xs leading-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-60 peer-disabled:cursor-not-allowed peer-disabled:opacity-60 leading-snug col-start-1 row-start-1',
    'flex select-none items-center gap-1.5 font-semibold text-muted-foreground text-xs group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-60 peer-disabled:cursor-not-allowed peer-disabled:opacity-60 leading-snug col-start-1 row-start-1',
  ],
  [
    'Heading, smaller text',
    'font-heading font-semibold text-[17px] font-heading font-semibold text-base',
    'font-heading font-semibold text-base',
  ],
  [
    'FieldDescription, amber colour',
    'font-normal text-muted-foreground text-xs leading-normal [&>a]:text-link [&>a]:underline-offset-4 [&>a:hover]:underline text-status-amber-fg',
    'font-normal text-xs leading-normal [&>a]:text-link [&>a]:underline-offset-4 [&>a:hover]:underline text-status-amber-fg',
  ],
  [
    'Field horizontal, flex to grid',
    'group/field flex w-full min-w-0 data-[invalid=true]:text-destructive flex-col gap-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5',
    'group/field w-full min-w-0 data-[invalid=true]:text-destructive flex-col gap-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5',
  ],
  [
    'Table head, right-aligned money column',
    'h-10 px-3 text-left align-middle font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em] first:pl-4 last:pr-4 w-30 text-right',
    'h-10 px-3 align-middle font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em] first:pl-4 last:pr-4 w-30 text-right',
  ],
  [
    'CodeInput box, phone sizes',
    'h-[54px] w-[46px] rounded-lg border-[1.5px] font-semibold text-[22px] lg:h-14 lg:w-[52px] h-12 w-10 text-xl sm:h-[54px] sm:w-[46px] sm:text-[22px] border-destructive data-[active=true]:border-destructive',
    'rounded-lg border-[1.5px] font-semibold lg:h-14 lg:w-[52px] h-12 w-10 text-xl sm:h-[54px] sm:w-[46px] sm:text-[22px] border-destructive data-[active=true]:border-destructive',
  ],
  [
    'Filter chip, square corners',
    'inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full border px-4 font-semibold text-sm outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring active:opacity-80 border-border bg-card text-foreground hover:bg-muted rounded-[10px] px-2',
    'inline-flex min-h-11 min-w-0 items-center justify-center gap-1.5 border font-semibold text-sm outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring active:opacity-80 border-border bg-card text-foreground hover:bg-muted rounded-[10px] px-2',
  ],
  [
    'Button default, tall on phones',
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-semibold text-sm transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 bg-primary text-primary-foreground shadow-button-primary hover:bg-primary-hover hover:shadow-button-primary-hover active:shadow-button-primary h-10 px-4 text-[13px] has-[>svg]:px-3 relative h-12 md:h-10",
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-semibold transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 bg-primary text-primary-foreground shadow-button-primary hover:bg-primary-hover hover:shadow-button-primary-hover active:shadow-button-primary px-4 text-[13px] has-[>svg]:px-3 relative h-12 md:h-10",
  ],
  [
    'Button outline, rose tint',
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-semibold text-sm transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 border-border bg-card text-foreground hover:bg-muted h-10 px-4 text-[13px] has-[>svg]:px-3 border-status-rose-border text-status-rose-fg hover:bg-status-rose-bg hover:text-status-rose-fg max-md:h-11 max-md:flex-1",
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-semibold transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 bg-card h-10 px-4 text-[13px] has-[>svg]:px-3 border-status-rose-border text-status-rose-fg hover:bg-status-rose-bg hover:text-status-rose-fg max-md:h-11 max-md:flex-1",
  ],
  [
    'Button sm as a pill',
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-semibold text-sm transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 border-border bg-card text-foreground hover:bg-muted h-8 px-3 text-xs has-[>svg]:px-2.5 h-7 rounded-full px-2.5 text-xs max-md:h-9",
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border font-semibold transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 border-border bg-card text-foreground hover:bg-muted has-[>svg]:px-2.5 h-7 rounded-full px-2.5 text-xs max-md:h-9",
  ],
  [
    'Icon button, bigger on phones',
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-semibold text-sm transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 border-border bg-card text-foreground hover:bg-muted size-10 size-11 md:size-9",
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-semibold text-sm transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 border-border bg-card text-foreground hover:bg-muted size-11 md:size-9",
  ],
  [
    'Button link, small text',
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent font-semibold text-sm transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 h-auto px-0 font-medium text-link underline-offset-4 hover:text-link-hover hover:underline h-10 px-4 text-[13px] has-[>svg]:px-3 h-auto text-xs",
    "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent transition-[color,background-color,border-color,box-shadow,opacity,translate] duration-150 ease-out outline-hidden active:translate-y-px focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-60 aria-invalid:border-destructive [&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 font-medium text-link underline-offset-4 hover:text-link-hover hover:underline px-4 has-[>svg]:px-3 h-auto text-xs",
  ],
  [
    'Avatar, smaller muted',
    'inline-flex size-7 shrink-0 select-none items-center justify-center rounded-full bg-primary font-bold text-[11px] text-primary-foreground size-6 border bg-muted text-[10px] text-foreground',
    'inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold size-6 border bg-muted text-[10px] text-foreground',
  ],
  [
    'Label, foreground override',
    'mb-1.5 font-semibold text-muted-foreground text-xs mb-0 text-foreground text-sm',
    'font-semibold mb-0 text-foreground text-sm',
  ],
  [
    'Textarea, monospace',
    'min-h-[72px] w-full resize-y rounded-md border border-input bg-card px-3 py-2.5 text-base text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted-foreground hover:border-input-hover md:text-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/25 disabled:cursor-not-allowed disabled:opacity-60 font-mono text-[13px]',
    'min-h-[72px] w-full resize-y rounded-md border border-input bg-card px-3 py-2.5 text-foreground outline-none transition-[border-color,box-shadow] duration-150 ease-out placeholder:text-muted-foreground hover:border-input-hover md:text-sm focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/25 disabled:cursor-not-allowed disabled:opacity-60 font-mono text-[13px]',
  ],
  [
    'Checkbox, smaller with brand ring',
    'peer size-[18px] shrink-0 rounded-[5px] border-[1.5px] border-control-border bg-card outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive size-5 ring-2 ring-brand ring-offset-2 ring-offset-card motion-safe:animate-in',
    'peer shrink-0 rounded-[5px] border-[1.5px] border-control-border bg-card outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-destructive size-5 ring-2 ring-brand ring-offset-2 ring-offset-card motion-safe:animate-in',
  ],
  [
    'OTP slot, error border',
    'relative flex items-center justify-center border-input bg-card text-foreground tabular-nums transition-[border-color] data-[active=true]:z-10 data-[active=true]:border-primary aria-invalid:border-destructive h-[54px] w-[46px] rounded-lg border-[1.5px] font-semibold text-[22px] lg:h-14 lg:w-[52px] border-destructive data-[active=true]:border-destructive',
    'relative flex items-center justify-center bg-card text-foreground tabular-nums transition-[border-color] data-[active=true]:z-10 aria-invalid:border-destructive h-[54px] w-[46px] rounded-lg border-[1.5px] font-semibold text-[22px] lg:h-14 lg:w-[52px] border-destructive data-[active=true]:border-destructive',
  ],
  [
    'Dropdown item, roomier',
    'relative flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-highlight data-[disabled]:opacity-50 pointer-coarse:min-h-11 [&_svg:not([class*=size-])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground pr-8 gap-3 py-2',
    'relative flex min-h-9 cursor-default select-none items-center rounded-md px-2.5 text-[13px] outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-highlight data-[disabled]:opacity-50 pointer-coarse:min-h-11 [&_svg:not([class*=size-])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground pr-8 gap-3 py-2',
  ],
  [
    'Alert amber',
    'relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg border px-4 py-3 text-[13px] leading-[1.45] has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-2.5 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current border-status-amber-border bg-status-amber-bg text-foreground [&>svg]:text-status-amber-fg',
    'relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg border px-4 py-3 text-[13px] leading-[1.45] has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-2.5 [&>svg]:size-4 [&>svg]:translate-y-0.5 border-status-amber-border bg-status-amber-bg text-foreground [&>svg]:text-status-amber-fg',
  ],
  [
    'Sheet width per breakpoint',
    'w-full gap-0 sm:w-[min(100vw,480px)] max-sm:border-l-0 max-sm:shadow-none sm:w-[min(100vw,640px)]',
    'w-full gap-0 max-sm:border-l-0 max-sm:shadow-none sm:w-[min(100vw,640px)]',
  ],
  [
    'Dropdown content, scrolls',
    'z-50 min-w-[12rem] overflow-hidden rounded-[10px] border bg-popover p-1 text-popover-foreground shadow-[0_12px_32px_rgb(10_12_30/0.16)] data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 motion-reduce:animate-none max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto min-w-44',
    'z-50 overflow-hidden rounded-[10px] border bg-popover p-1 text-popover-foreground shadow-[0_12px_32px_rgb(10_12_30/0.16)] data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 motion-reduce:animate-none max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto min-w-44',
  ],
]

const EDGE_CASES: [string, string][] = [
  // Padding and margin, by axis and side
  ['p-4 px-2', 'p-4 px-2'],
  ['px-2 p-4', 'p-4'],
  ['pl-1 px-2', 'px-2'],
  ['px-2 pl-1', 'px-2 pl-1'],
  ['ps-1 pe-2 px-3', 'px-3'],
  ['py-2 pt-1', 'py-2 pt-1'],
  ['pt-1 pb-2 py-3', 'py-3'],
  ['m-0 mx-auto', 'm-0 mx-auto'],
  ['mx-auto m-0', 'm-0'],
  ['ml-auto mx-2', 'mx-2'],
  ['-mt-1 mt-2', 'mt-2'],
  ['mt-2 -mt-1', '-mt-1'],
  // Gap, sizes
  ['gap-x-1 gap-y-2 gap-3', 'gap-3'],
  ['gap-3 gap-x-1', 'gap-3 gap-x-1'],
  ['w-2 h-2 size-4', 'size-4'],
  ['size-4 w-2', 'size-4 w-2'],
  ['min-w-0 min-w-11', 'min-w-11'],
  ['max-w-none max-w-[42px]', 'max-w-[42px]'],
  ['w-full w-[42px]', 'w-[42px]'],
  ['w-1/2 w-1/3', 'w-1/3'],
  ['h-auto h-(--tabbar-height)', 'h-(--tabbar-height)'],
  ['min-h-dvh min-h-[calc(100dvh-3rem)]', 'min-h-[calc(100dvh-3rem)]'],
  // Text: size, colour, alignment and wrapping are separate groups
  ['text-sm text-muted-foreground', 'text-sm text-muted-foreground'],
  ['text-muted-foreground text-sm', 'text-muted-foreground text-sm'],
  ['text-sm text-[13px]', 'text-[13px]'],
  ['text-[13px] text-brand', 'text-[13px] text-brand'],
  ['text-xs text-[length:var(--size)]', 'text-[length:var(--size)]'],
  ['text-muted-foreground text-foreground/70', 'text-foreground/70'],
  ['text-left text-right', 'text-right'],
  ['text-sm text-left', 'text-sm text-left'],
  ['text-balance text-pretty', 'text-pretty'],
  ['leading-5 text-sm/6', 'text-sm/6'],
  ['text-sm/6 leading-5', 'text-sm/6 leading-5'],
  ['leading-none leading-[1.1]', 'leading-[1.1]'],
  ['tracking-wide tracking-[-0.02em]', 'tracking-[-0.02em]'],
  ['font-semibold font-medium', 'font-medium'],
  ['font-heading font-semibold', 'font-heading font-semibold'],
  ['font-heading font-sans', 'font-sans'],
  ['font-medium font-[550]', 'font-[550]'],
  ['whitespace-nowrap whitespace-normal', 'whitespace-normal'],
  ['break-words break-all', 'break-all'],
  // Background, border, radius, shadow
  ['bg-muted bg-primary/10', 'bg-primary/10'],
  ['bg-(--token) bg-card', 'bg-card'],
  ['bg-card bg-transparent', 'bg-transparent'],
  ['border border-2', 'border-2'],
  ['border-2 border-border', 'border-2 border-border'],
  ['border-border border-transparent', 'border-transparent'],
  ['border-l-primary border-transparent', 'border-transparent'],
  ['border-transparent border-l-primary', 'border-transparent border-l-primary'],
  ['border-t border', 'border'],
  ['border border-t-0', 'border border-t-0'],
  ['border-x border-l-2', 'border-x border-l-2'],
  ['border-l-2 border-x', 'border-x'],
  ['border-solid border-dashed', 'border-dashed'],
  ['border-dashed border-2', 'border-dashed border-2'],
  ['rounded-md rounded-t-lg', 'rounded-md rounded-t-lg'],
  ['rounded-t-lg rounded-md', 'rounded-md'],
  ['rounded-r-md rounded-full', 'rounded-full'],
  ['rounded-[10px] rounded-full', 'rounded-full'],
  ['shadow-sm shadow-none', 'shadow-none'],
  ['shadow-lg shadow-[0_1px_2px_rgb(0_0_0/0.1)]', 'shadow-[0_1px_2px_rgb(0_0_0/0.1)]'],
  ['shadow-button-primary shadow-none', 'shadow-button-primary shadow-none'],
  // Display, position, inset, z, opacity
  ['block hidden', 'hidden'],
  ['hidden flex', 'flex'],
  ['flex grid', 'grid'],
  ['table table-cell', 'table-cell'],
  ['static relative', 'relative'],
  ['absolute sticky', 'sticky'],
  ['inset-0 top-2', 'inset-0 top-2'],
  ['top-2 inset-0', 'inset-0'],
  ['left-1 inset-x-0', 'inset-x-0'],
  ['inset-x-0 left-1', 'inset-x-0 left-1'],
  ['inset-y-0 bottom-1', 'inset-y-0 bottom-1'],
  ['bottom-(--tabbar-height) bottom-0', 'bottom-0'],
  ['z-10 z-[60]', 'z-[60]'],
  ['-z-10 z-10', 'z-10'],
  ['opacity-50 opacity-[0.12]', 'opacity-[0.12]'],
  // Ring, outline
  ['ring ring-2', 'ring-2'],
  ['ring-2 ring-brand', 'ring-2 ring-brand'],
  ['ring-brand ring-ring/30', 'ring-ring/30'],
  ['ring-[3px] ring-0', 'ring-0'],
  ['ring-offset-2 ring-offset-card', 'ring-offset-2 ring-offset-card'],
  ['outline-hidden outline-none', 'outline-none'],
  ['outline-2 outline-ring', 'outline-2 outline-ring'],
  ['outline outline-2', 'outline-2'],
  ['outline-offset-2 -outline-offset-2', '-outline-offset-2'],
  // Layout
  ['cursor-pointer cursor-not-allowed', 'cursor-not-allowed'],
  ['justify-start justify-between', 'justify-between'],
  ['items-start items-center', 'items-center'],
  ['self-start self-auto', 'self-auto'],
  ['place-content-center content-start', 'place-content-center content-start'],
  ['overflow-x-auto overflow-hidden', 'overflow-hidden'],
  ['overflow-hidden overflow-x-auto', 'overflow-hidden overflow-x-auto'],
  ['line-clamp-2 block', 'line-clamp-2 block'],
  ['block overflow-hidden line-clamp-2', 'line-clamp-2'],
  ['grid-cols-2 grid-cols-[1fr_auto]', 'grid-cols-[1fr_auto]'],
  ['col-span-2 col-start-1', 'col-span-2 col-start-1'],
  ['flex-1 flex-none', 'flex-none'],
  ['basis-48 flex-1', 'flex-1'],
  ['flex flex-col', 'flex flex-col'],
  ['flex-row flex-col', 'flex-col'],
  ['flex-wrap flex-nowrap', 'flex-nowrap'],
  ['shrink-0 shrink', 'shrink'],
  ['order-1 order-2', 'order-2'],
  ['space-y-2 space-y-4', 'space-y-4'],
  // Motion and transforms
  ['transition-colors transition-[width]', 'transition-[width]'],
  ['duration-150 duration-200', 'duration-200'],
  ['animate-in animate-pulse', 'animate-in animate-pulse'],
  ['translate-x-0 -translate-x-1/2', '-translate-x-1/2'],
  ['-translate-x-1/2 translate-x-0', 'translate-x-0'],
  ['translate-x-1 translate-y-1', 'translate-x-1 translate-y-1'],
  ['rotate-180 rotate-0', 'rotate-0'],
  // Arbitrary properties
  ['[animation-delay:60ms] [animation-delay:120ms]', '[animation-delay:120ms]'],
  [
    '[animation-delay:60ms] [animation-duration:1s]',
    '[animation-delay:60ms] [animation-duration:1s]',
  ],
  // Variants: same variant conflicts, different variants never do
  ['hover:bg-muted hover:bg-card', 'hover:bg-card'],
  ['hover:bg-muted bg-card', 'hover:bg-muted bg-card'],
  ['bg-card hover:bg-muted', 'bg-card hover:bg-muted'],
  ['sm:px-4 md:px-2', 'sm:px-4 md:px-2'],
  ['sm:px-4 sm:px-2', 'sm:px-2'],
  ['dark:hover:bg-muted hover:dark:bg-card', 'hover:dark:bg-card'],
  ['data-[state=open]:bg-muted data-[state=open]:bg-card', 'data-[state=open]:bg-card'],
  [
    'data-[state=open]:bg-muted data-[state=closed]:bg-card',
    'data-[state=open]:bg-muted data-[state=closed]:bg-card',
  ],
  ['aria-invalid:border-destructive aria-invalid:border-ring', 'aria-invalid:border-ring'],
  ['group-hover:opacity-100 group-hover:opacity-50', 'group-hover:opacity-50'],
  [
    'group-data-[state=open]/role:rotate-180 group-data-[state=open]/role:rotate-0',
    'group-data-[state=open]/role:rotate-0',
  ],
  ['has-[>svg]:px-3 has-[>svg]:px-2', 'has-[>svg]:px-2'],
  ['has-[>svg]:px-3 px-2', 'has-[>svg]:px-3 px-2'],
  ['[&_svg]:size-4 [&_svg]:size-3', '[&_svg]:size-3'],
  ["[&_svg:not([class*='size-'])]:size-4 size-3", "[&_svg:not([class*='size-'])]:size-4 size-3"],
  ['max-md:h-11 h-10', 'max-md:h-11 h-10'],
  ['md:h-10 max-md:h-11', 'md:h-10 max-md:h-11'],
  // Important
  ['px-3! px-2', 'px-3! px-2'],
  ['!px-3 px-2', '!px-3 px-2'],
  ['px-2 px-3!', 'px-2 px-3!'],
  ['px-2! px-3!', 'px-3!'],
  ['hover:!bg-card hover:bg-muted', 'hover:!bg-card hover:bg-muted'],
  // Unknown classes pass through untouched
  ['group peer focus-ring group', 'group peer focus-ring group'],
  ['card-widget p-2 card-widget p-4', 'card-widget card-widget p-4'],
  ['animate-auth-breathe animate-auth-dot', 'animate-auth-breathe animate-auth-dot'],
  ['mask-none mask-r-from-85%', 'mask-none mask-r-from-85%'],
  ['pb-safe pb-4', 'pb-safe pb-4'],
  // Look-alike prefixes that must not be read as a colour, size or inset
  ['bg-linear-to-r bg-card', 'bg-linear-to-r bg-card'],
  ['bg-card bg-cover', 'bg-card bg-cover'],
  ['bg-[url(/a.png)] bg-card', 'bg-[url(/a.png)] bg-card'],
  ['border-spacing-2 border-border', 'border-spacing-2 border-border'],
  ['border-collapse border-border', 'border-collapse border-border'],
  ['text-shadow-sm text-foreground', 'text-shadow-sm text-foreground'],
  ['text-nowrap text-ellipsis', 'text-nowrap text-ellipsis'],
  ['inset-shadow-sm inset-0', 'inset-shadow-sm inset-0'],
  ['sm:justify-self-end sm:justify-between', 'sm:justify-self-end sm:justify-between'],
  ['ring-inset ring-brand', 'ring-inset ring-brand'],
  ['ring-offset-2 ring-brand', 'ring-offset-2 ring-brand'],
  ['outline-offset-2 outline-ring', 'outline-offset-2 outline-ring'],
  ['shadow-[inset_2px_0_0_var(--color-brand)] shadow-sm', 'shadow-sm'],
  ['text-[13px]/6 leading-4', 'text-[13px]/6 leading-4'],
  ['leading-4 text-[13px]/6', 'text-[13px]/6'],
  // The More sheets: our pb-safe @utility and the caller's override both stay, as before
  [
    'pb-safe pb-[max(1rem,env(safe-area-inset-bottom))]',
    'pb-safe pb-[max(1rem,env(safe-area-inset-bottom))]',
  ],
]

describe('cn', () => {
  it.each(REAL_CALL_SITES)('matches tailwind-merge for %s', (_site, input, expected) => {
    expect(cn(input)).toBe(expected)
  })

  it.each(EDGE_CASES)('merges "%s" as tailwind-merge did', (input, expected) => {
    expect(cn(input)).toBe(expected)
  })

  it('joins conditional, object and array inputs before merging', () => {
    expect(cn('p-2 text-sm', false, null, undefined, { 'p-4': true, hidden: false }, ['m-1'])).toBe(
      'text-sm p-4 m-1',
    )
  })

  it('lets a caller className override a variant', () => {
    expect(cn('h-10 px-4 text-[13px] has-[>svg]:px-3', 'h-12 px-6')).toBe(
      'text-[13px] has-[>svg]:px-3 h-12 px-6',
    )
  })

  it('trims and collapses whitespace', () => {
    expect(cn('  p-2   p-4  ')).toBe('p-4')
    expect(cn('')).toBe('')
    expect(cn()).toBe('')
  })

  it('returns the same result when called again with the same input', () => {
    const input = 'flex hidden md:flex md:grid px-2 px-4'
    expect(mergeClasses(input)).toBe('hidden md:grid px-4')
    expect(mergeClasses(input)).toBe('hidden md:grid px-4')
  })

  it('handles long lists and unbalanced brackets without hanging', () => {
    const many = Array.from({ length: 400 }, (_, i) => `w-${i} hover:p-${i}`).join(' ')
    expect(cn(many)).toBe('w-399 hover:p-399')
    const brackets = '['.repeat(5000)
    expect(cn(`${brackets} p-2 p-4`) === `${brackets} p-4`).toBe(true)
  })
})

// Where this differs from tailwind-merge (decision 0039): groups it isn't worth carrying, so both
// classes reach the DOM, as plain clsx would. None of these pairs occurs in a cn() or cva() call
// in the app (every call site was checked against tailwind-merge when it was removed).
// [input, cn result, what tailwind-merge returned]
const DEGRADES: [string, string, string][] = [
  ['absolute -mt-1 sr-only', 'absolute -mt-1 sr-only', 'sr-only'],
  [
    '@container @container/field-group',
    '@container @container/field-group',
    '@container/field-group',
  ],
  ['scroll-mt-2 scroll-my-1', 'scroll-mt-2 scroll-my-1', 'scroll-my-1'],
  ['uppercase normal-case', 'uppercase normal-case', 'normal-case'],
  ['underline no-underline', 'underline no-underline', 'no-underline'],
  [
    'underline-offset-2 underline-offset-4',
    'underline-offset-2 underline-offset-4',
    'underline-offset-4',
  ],
  [
    'decoration-dashed decoration-dotted',
    'decoration-dashed decoration-dotted',
    'decoration-dotted',
  ],
  ['tabular-nums proportional-nums', 'tabular-nums proportional-nums', 'proportional-nums'],
  ['truncate text-ellipsis', 'truncate text-ellipsis', 'text-ellipsis'],
  ['rounded-tl-sm rounded-t-md', 'rounded-tl-sm rounded-t-md', 'rounded-t-md'],
  ['visible invisible', 'visible invisible', 'invisible'],
  [
    'content-start place-content-center',
    'content-start place-content-center',
    'place-content-center',
  ],
  ['animate-spin animate-none', 'animate-spin animate-none', 'animate-none'],
  ['object-contain object-cover', 'object-contain object-cover', 'object-cover'],
  ['fill-primary fill-logo-dot', 'fill-primary fill-logo-dot', 'fill-logo-dot'],
  ['origin-center origin-(--x)', 'origin-center origin-(--x)', 'origin-(--x)'],
  ['align-middle align-top', 'align-middle align-top', 'align-top'],
]

describe('cn departures from tailwind-merge', () => {
  it.each(DEGRADES)('keeps both classes of "%s"', (input, expected) => {
    expect(cn(input)).toBe(expected)
  })

  it('groups any value under a known prefix (tailwind-merge checked the value)', () => {
    expect(cn('my-widget my-2')).toBe('my-2')
  })
})
