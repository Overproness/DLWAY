import { memo } from "react";
import { Card } from "@/components/ui/card";
import { AppearancePreview, IconPackList, IconPackNote, ThemeList } from "@/components/studio/explorer/AppearancePicker";

/** The Explorer's colour theme and file icon pack: the same two lists as the Appearance menu in the
 *  Explorer's header, with a mock-up to see the choice on, since the Explorer is not on screen here. */
export const ExplorerAppearanceCard = memo(function ExplorerAppearanceCard() {
  return (
    <Card className="p-6">
      <h3 className="text-sm font-semibold">Explorer</h3>
      <p className="mb-5 mt-1 text-xs leading-relaxed text-muted-foreground">
        A colour theme for the code editor and the Explorer around it, and the icons its files and folders are shown with. The rest of the Studio keeps the theme above. The same choices are behind the palette button in the Explorer&apos;s header.
      </p>
      <AppearancePreview />
      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-medium">Colour theme</h4>
          <div className="max-h-[372px] overflow-y-auto rounded-lg border border-border p-1.5">
            <ThemeList />
          </div>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-medium">File icons</h4>
          <div className="rounded-lg border border-border p-1.5">
            <IconPackList />
          </div>
          <div className="mt-2.5">
            <IconPackNote />
          </div>
        </div>
      </div>
    </Card>
  );
});
