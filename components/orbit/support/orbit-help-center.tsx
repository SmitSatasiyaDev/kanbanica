"use client";

import { TrashIcon } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { orbitFetcher } from "@/components/orbit/orbit-fetcher";
import { OrbitLoadError } from "@/components/orbit/orbit-load-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, sendJson } from "./send-json";

interface Article {
  authorId: string;
  body: unknown;
  category: string;
  createdAt: string;
  id: string;
  isPublished: boolean;
  orderIndex: number;
  publishedAt: string | null;
  slug: string;
  title: string;
  updatedAt: string;
}

const HELP_URL = "/api/admin/support/help";

export function OrbitHelpCenter() {
  const { data, error, isLoading, mutate } = useSWR<{ articles: Article[] }>(
    HELP_URL,
    orbitFetcher
  );
  const articles = data?.articles ?? [];

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Article | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [category, setCategory] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [isPublished, setIsPublished] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Article | null>(null);
  const [deleting, setDeleting] = useState(false);

  function openNew() {
    setTitle("");
    setSlug("");
    setCategory("");
    setBodyText("");
    setIsPublished(false);
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(article: Article) {
    setTitle(article.title);
    setSlug(article.slug);
    setCategory(article.category);
    setBodyText(
      typeof article.body === "string"
        ? article.body
        : JSON.stringify(article.body, null, 2)
    );
    setIsPublished(article.isPublished);
    setEditing(article);
    setFormOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        title,
        slug: slug || undefined,
        category,
        body: bodyText,
        isPublished,
      };
      if (editing) {
        await sendJson(
          `${HELP_URL}/${editing.id}`,
          "PATCH",
          payload,
          "Couldn't save this article."
        );
      } else {
        const created = await sendJson<{ article: { id: string } }>(
          HELP_URL,
          "POST",
          payload,
          "Couldn't save this article."
        );
        // The create route ignores `isPublished`, so publish in a second call.
        if (isPublished) {
          try {
            await sendJson(
              `${HELP_URL}/${created.article.id}`,
              "PATCH",
              { isPublished: true },
              "Couldn't publish this article."
            );
          } catch (err) {
            toast.error(
              `Article created as a draft. ${errorMessage(err, "Couldn't publish it.")}`
            );
            setFormOpen(false);
            await mutate();
            return;
          }
        }
      }
      toast.success(editing ? "Article saved." : "Article created.");
      setFormOpen(false);
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't save this article."));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    try {
      await sendJson(
        `${HELP_URL}/${deleteTarget.id}`,
        "DELETE",
        undefined,
        "Couldn't delete this article."
      );
      toast.success("Article deleted.");
      setDeleteTarget(null);
      await mutate();
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't delete this article."));
    } finally {
      setDeleting(false);
    }
  }

  async function handleTogglePublish(article: Article) {
    const publish = !article.isPublished;
    try {
      await sendJson(
        `${HELP_URL}/${article.id}`,
        "PATCH",
        { isPublished: publish },
        publish
          ? "Couldn't publish this article."
          : "Couldn't unpublish this article."
      );
      toast.success(publish ? "Article published." : "Article unpublished.");
      await mutate();
    } catch (err) {
      toast.error(
        errorMessage(
          err,
          publish
            ? "Couldn't publish this article."
            : "Couldn't unpublish this article."
        )
      );
    }
  }

  const grouped = new Map<string, Article[]>();
  for (const a of articles) {
    const items = grouped.get(a.category);
    if (items) {
      items.push(a);
    } else {
      grouped.set(a.category, [a]);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-base-content/60 text-sm">
          {articles.length} {articles.length === 1 ? "article" : "articles"}
        </p>
        <Button className="self-start sm:self-auto" onClick={openNew}>
          New article
        </Button>
      </div>

      {error ? (
        <OrbitLoadError error={error} />
      ) : isLoading ? (
        <div aria-busy="true" className="space-y-3">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : articles.length === 0 ? (
        <div className="py-12 text-center text-base-content/60">
          No articles yet. Create the first one.
        </div>
      ) : (
        <div className="space-y-8">
          {[...grouped.entries()].map(([cat, items]) => (
            <section className="space-y-3" key={cat}>
              <h2 className="font-semibold text-base-content/60 text-sm">
                {cat}
              </h2>
              <Card className="py-0">
                <CardContent className="p-0">
                  <Table className="min-w-240 table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[28%]">Title</TableHead>
                        <TableHead className="w-[22%]">Slug</TableHead>
                        <TableHead className="w-[11%]">Status</TableHead>
                        <TableHead className="w-[12%]">Updated</TableHead>
                        <TableHead className="w-[27%]">
                          <span className="sr-only">Actions</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {items.map((a) => (
                        <TableRow key={a.id}>
                          <TableCell className="min-w-48 whitespace-normal font-medium">
                            {a.title}
                          </TableCell>
                          <TableCell
                            className="truncate font-mono text-base-content/60 text-xs"
                            title={a.slug}
                          >
                            {a.slug}
                          </TableCell>
                          <TableCell>
                            <Badge
                              className={
                                a.isPublished ? "text-success" : undefined
                              }
                              variant={a.isPublished ? "default" : "outline"}
                            >
                              {a.isPublished ? "Published" : "Draft"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-base-content/60">
                            {new Date(a.updatedAt).toLocaleDateString()}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                onClick={() => openEdit(a)}
                                size="sm"
                                variant="ghost"
                              >
                                Edit
                              </Button>
                              <Button
                                onClick={() => handleTogglePublish(a)}
                                size="sm"
                                variant="ghost"
                              >
                                {a.isPublished ? "Unpublish" : "Publish"}
                              </Button>
                              <Button
                                className="text-error"
                                onClick={() => setDeleteTarget(a)}
                                size="sm"
                                variant="ghost"
                              >
                                Delete
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </section>
          ))}
        </div>
      )}

      <Dialog
        onOpenChange={(open) => !(open || deleting) && setDeleteTarget(null)}
        open={!!deleteTarget}
      >
        <DialogContent className="text-center sm:max-w-xs">
          <div className="flex flex-col items-center gap-3 pt-2">
            <div className="flex size-12 items-center justify-center rounded-full bg-error/10">
              <TrashIcon className="size-6 text-error" weight="fill" />
            </div>
            <div>
              <DialogTitle className="font-bold text-base">
                Delete this article?
              </DialogTitle>
              <DialogDescription>
                It disappears from the help center at once.
              </DialogDescription>
              {deleteTarget && (
                <p className="mt-2 break-words font-medium text-sm">
                  {deleteTarget.title}
                </p>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              variant="outline"
            >
              Cancel
            </Button>
            <Button
              className="flex-1"
              disabled={deleting}
              onClick={confirmDelete}
              variant="destructive"
            >
              {deleting ? "Deleting…" : "Delete article"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setFormOpen} open={formOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit article" : "New article"}
            </DialogTitle>
          </DialogHeader>
          <form className="space-y-4" onSubmit={handleSave}>
            <div className="space-y-1.5">
              <Label htmlFor="help-title">Title</Label>
              <Input
                id="help-title"
                onChange={(e) => setTitle(e.target.value)}
                required
                value={title}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="help-slug">Slug (optional)</Label>
                <Input
                  id="help-slug"
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="Made from the title if empty"
                  value={slug}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="help-category">Category</Label>
                <Input
                  id="help-category"
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. Getting started"
                  required
                  value={category}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="help-body">Content (plain text or JSON)</Label>
              <Textarea
                className="min-h-56"
                id="help-body"
                onChange={(e) => setBodyText(e.target.value)}
                placeholder="Article content…"
                required
                rows={10}
                value={bodyText}
              />
            </div>
            <div className="flex items-center gap-3">
              <Switch
                checked={isPublished}
                id="help-published"
                onCheckedChange={setIsPublished}
              />
              <Label htmlFor="help-published">
                Published (visible to all users)
              </Label>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                onClick={() => setFormOpen(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button disabled={saving} type="submit">
                {saving ? "Saving…" : "Save article"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
