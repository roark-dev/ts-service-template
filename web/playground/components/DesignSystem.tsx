import { Bold, Italic, Moon, Plus } from 'lucide-react';
import { Avatar, AvatarFallback } from '../../src/components/ui/avatar';
import { Badge } from '../../src/components/ui/badge';
import { Button } from '../../src/components/ui/button';
import { Checkbox } from '../../src/components/ui/checkbox';
import { cn } from '../../src/components/ui/cn';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../src/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../src/components/ui/dropdown-menu';
import { Input } from '../../src/components/ui/input';
import { Kbd } from '../../src/components/ui/kbd';
import { Label } from '../../src/components/ui/label';
import { Separator } from '../../src/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../src/components/ui/tabs';
import { Textarea } from '../../src/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../src/components/ui/tooltip';
import { Foundations, Row, Section } from './DesignFoundations';

const buttonVariants = ['default', 'secondary', 'outline', 'ghost', 'destructive', 'link'] as const;
// Every class is spelled out so Tailwind's scanner generates it.
const tones = [
  ['Success', 'bg-success'],
  ['Warning', 'bg-warning'],
  ['Info', 'bg-info'],
] as const;
const people = ['AL', 'GH', 'KJ', 'MR'];

function Gallery({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <div
      className={cn(
        theme,
        'space-y-8 rounded-xl border border-border bg-background p-6 text-foreground',
      )}
    >
      <h2 className="text-lg font-semibold capitalize">{theme}</h2>

      <Foundations />

      <Section title="Button">
        {(['default', 'sm'] as const).map((size) => (
          <Row key={size}>
            {buttonVariants.map((variant) => (
              <Button key={variant} variant={variant} size={size}>
                {variant}
              </Button>
            ))}
          </Row>
        ))}
        <Row>
          <Button disabled>Disabled</Button>
          <Button>
            <Plus aria-hidden="true" className="size-4" />
            With icon
          </Button>
          <Button size="icon" variant="outline" aria-label="Bold">
            <Bold aria-hidden="true" className="size-4" />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Italic">
            <Italic aria-hidden="true" className="size-4" />
          </Button>
        </Row>
      </Section>

      <Section title="Input and textarea">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input aria-label="Default size input" placeholder="Default size" />
          <Input aria-label="Small input" size="sm" placeholder="Small size" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input aria-label="Default input" placeholder="Placeholder" />
          <Input aria-label="Filled input" defaultValue="Filled value" />
          <Input aria-label="Invalid input" aria-invalid defaultValue="Invalid" />
          <Input aria-label="Disabled input" disabled placeholder="Disabled" />
        </div>
        <Textarea aria-label="Textarea" placeholder="Write a description…" />
      </Section>

      <Section title="Checkbox and label">
        <Row>
          {[
            ['unchecked', false, false],
            ['checked', true, false],
            ['disabled', false, true],
          ].map(([name, checked, disabled]) => (
            <div key={String(name)} className="flex items-center gap-2">
              <Checkbox
                id={`${theme}-${String(name)}`}
                defaultChecked={checked === true}
                disabled={disabled === true}
              />
              <Label htmlFor={`${theme}-${String(name)}`} className="capitalize">
                {name}
              </Label>
            </div>
          ))}
        </Row>
      </Section>

      <Section title="Badge">
        <Row>
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="destructive">Destructive</Badge>
          {tones.map(([name, dot]) => (
            <Badge key={name} variant="outline" className="font-normal">
              <span aria-hidden="true" className={cn('size-2 rounded-full', dot)} />
              {name}
            </Badge>
          ))}
        </Row>
      </Section>

      <Section title="Avatar, kbd and separator">
        <Row>
          {people.map((person) => (
            <Avatar key={person}>
              <AvatarFallback>{person}</AvatarFallback>
            </Avatar>
          ))}
          {people.slice(0, 2).map((person) => (
            <Avatar key={person} size="sm">
              <AvatarFallback>{person}</AvatarFallback>
            </Avatar>
          ))}
          <Separator orientation="vertical" />
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
          <Kbd>C</Kbd>
        </Row>
        <Separator />
      </Section>

      <Section title="Tabs">
        <Tabs defaultValue="list">
          <TabsList>
            <TabsTrigger value="list">List</TabsTrigger>
            <TabsTrigger value="board">Board</TabsTrigger>
          </TabsList>
          <TabsContent value="list" className="pt-2 text-sm text-muted-foreground">
            List panel
          </TabsContent>
          <TabsContent value="board" className="pt-2 text-sm text-muted-foreground">
            Board panel
          </TabsContent>
        </Tabs>
      </Section>

      <Section title="Overlays">
        <p className="text-xs text-muted-foreground">
          Overlays render in a portal outside this panel, so they follow the page theme. Switch it
          with the button at the top.
        </p>
        <Row>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="sm">
                Hover for tooltip
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              Tooltip <Kbd className="ml-1">T</Kbd>
            </TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                Dropdown menu
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Actions</DropdownMenuLabel>
              <DropdownMenuItem>Edit</DropdownMenuItem>
              <DropdownMenuItem disabled>Disabled</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked>Checked item</DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                Dialog
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Dialog title</DialogTitle>
                <DialogDescription>Supporting text for the dialog.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button>Confirm</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Row>
      </Section>
    </div>
  );
}

// The page theme sits on <html> so portalled overlays inherit it.
function togglePageTheme() {
  document.documentElement.classList.toggle('dark');
}

export function DesignSystem() {
  return (
    <div className="space-y-6 p-6">
      <header className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">Design system</h1>
          <Button variant="outline" size="sm" onClick={togglePageTheme}>
            <Moon aria-hidden="true" className="size-4" />
            Toggle page theme
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Every token and component, in both themes. Edit <code>web/src/styles.css</code> or a file
          in <code>web/src/components/ui</code> and this page updates live.
        </p>
      </header>
      <div className="grid gap-6 2xl:grid-cols-2">
        <Gallery theme="light" />
        <Gallery theme="dark" />
      </div>
    </div>
  );
}
