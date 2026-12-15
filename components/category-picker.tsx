'use client';

import type { Category } from '@/lib/ai/taxonomy';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

interface CategoryPickerProps {
  categories: readonly Category[];
  selected: Category[];
  onToggle: (category: Category) => void;
}

export function CategoryPicker({ categories, selected, onToggle }: CategoryPickerProps) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {categories.map(category => {
        const id = `category-${category}`;
        return (
          <div key={category} className="flex items-center gap-2">
            <Checkbox id={id} checked={selected.includes(category)} onCheckedChange={() => onToggle(category)} />
            <Label htmlFor={id} className="font-normal">
              {category}
            </Label>
          </div>
        );
      })}
    </div>
  );
}
