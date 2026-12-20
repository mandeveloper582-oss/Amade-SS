import { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import {
  ArrowLeft, BookOpen, ChevronLeft, ChevronRight, LogOut, Plus, Search, ShieldCheck, Trash2,
} from "lucide-react";
import { useAdminAuth } from "../context/adminAuthContextValue";
import api, { resolveMediaUrl } from "../services/api";

const emptyCourse = {
  title: "",
  subtitle: "",
  description: "",
  thumbnail: "",
  category: "General",
  status: "draft",
  duration: "4 weeks",
  level: "Beginner",
  language: "English",
  instructorName: "",
  technologies: "",
  learningObjectives: "",
  whatStudentsWillLearn: "",
  prerequisites: "",
  price: "0",
  isPublished: false,
  isCurriculumPublic: false,
};

const createEmptyLesson = () => ({
  title: "",
  description: "",
  englishContent: "",
  oromoSummary: "",
  practicalExamples: "",
  codeExamples: "",
  codeLanguage: "javascript",
  estimatedMinutes: 15,
  order: 1,
  isPublished: false,
  isRequired: true,
});

const createEmptyModule = () => ({
  title: "",
  description: "",
  isPublished: false,
  lessons: [createEmptyLesson()],
});

function AdminCourses() {
  const { user, isLoading: isAuthLoading, logout } = useAdminAuth();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null);
  const [editingCourse, setEditingCourse] = useState(null);
  const [curriculum, setCurriculum] = useState([]);
  const [savedCourseId, setSavedCourseId] = useState("");
  const [isLoadingCurriculum, setIsLoadingCurriculum] = useState(false);
  const [showCoursePreview, setShowCoursePreview] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingThumbnail, setIsUploadingThumbnail] = useState(false);
  const [deletingCourseId, setDeletingCourseId] = useState(null);
  const [formError, setFormError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  const loadCourses = useCallback(async (signal) => {
    setIsLoading(true);
    setError("");
    try {
      const response = await api.get("/courses/admin", {
        params: { page, limit: 10, search, status },
        signal,
      });
      setResult(response.data.data);
    } catch (requestError) {
      if (requestError.name !== "CanceledError") {
        setError(requestError.response?.data?.message || "Courses could not be loaded. Please try again.");
      }
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  }, [page, search, status]);

  useEffect(() => {
    if (!user) return undefined;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => loadCourses(controller.signal), 0);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [loadCourses, refreshKey, user]);

  if (isAuthLoading) {
    return <div className="grid min-h-screen place-items-center text-slate-600">Restoring secure session...</div>;
  }
  if (!user) {
    return <Navigate to="/admin/login" replace />;
  }

  const startCreate = () => {
    setEditingCourse(null);
    setSavedCourseId("");
    setIsLoadingCurriculum(false);
    setCurriculum([createEmptyModule()]);
    setForm(emptyCourse);
    setShowCoursePreview(false);
    setFormError("");
  };

  const startEdit = async (course) => {
    setEditingCourse(course);
    setSavedCourseId(course._id);
    setShowCoursePreview(false);
    setIsLoadingCurriculum(true);
    setForm({
      title: course.title || "",
      subtitle: course.subtitle || "",
      description: course.description || "",
      thumbnail: course.thumbnail || "",
      category: course.category || "General",
      status: course.status || "draft",
      duration: course.duration || "",
      level: course.level || "",
      language: course.language || "English",
      instructorName: course.instructorName || "",
      technologies: (course.technologies || []).join(", "),
      learningObjectives: (course.learningObjectives || []).join("\n"),
      whatStudentsWillLearn: (course.whatStudentsWillLearn || []).join("\n"),
      prerequisites: (course.prerequisites || []).join("\n"),
      price: String(course.price ?? 0),
      isPublished: Boolean(course.isPublished),
      isCurriculumPublic: Boolean(course.isCurriculumPublic),
    });
    setFormError("");
    try {
      const options = { authTokenKey: "amade_admin_token" };
      const [moduleResponse, lessonResponse] = await Promise.all([
        api.get(`/modules/course/${course._id}`, options),
        api.get(`/courses/${course._id}/lessons`, options),
      ]);
      const lessons = lessonResponse.data.data || [];
      const modules = moduleResponse.data.data || [];
      const loadedCurriculum = modules.map((module) => ({
        ...module,
        lessons: lessons
          .filter((lesson) => String(lesson.module?._id || lesson.module || "") === String(module._id))
          .map((lesson) => ({
            ...createEmptyLesson(),
            ...lesson,
            estimatedMinutes: lesson.estimatedMinutes || 15,
          })),
      }));
      const ungroupedLessons = lessons
        .filter((lesson) => !lesson.module)
        .map((lesson) => ({
          ...createEmptyLesson(),
          ...lesson,
          estimatedMinutes: lesson.estimatedMinutes || 15,
        }));
      if (ungroupedLessons.length) {
        loadedCurriculum.push({
          _id: "",
          title: "Course lessons",
          description: "Existing lessons not assigned to a module",
          isPublished: false,
          lessons: ungroupedLessons,
          isLegacyGroup: true,
        });
      }
      setCurriculum(loadedCurriculum.length ? loadedCurriculum : [createEmptyModule()]);
    } catch (requestError) {
      setCurriculum([]);
      setFormError(requestError.response?.data?.message || "Course curriculum could not be loaded.");
    } finally {
      setIsLoadingCurriculum(false);
    }
  };

  const closeForm = () => {
    setEditingCourse(null);
    setSavedCourseId("");
    setCurriculum([]);
    setForm(null);
    setShowCoursePreview(false);
    setFormError("");
  };

  const updateModuleDraft = (moduleIndex, field, value) => {
    setCurriculum((current) => current.map((module, index) => (
      index === moduleIndex ? { ...module, [field]: value } : module
    )));
  };

  const updateLessonDraft = (moduleIndex, lessonIndex, field, value) => {
    setCurriculum((current) => current.map((module, index) => (
      index === moduleIndex
        ? {
          ...module,
          lessons: module.lessons.map((lesson, itemIndex) => (
            itemIndex === lessonIndex ? { ...lesson, [field]: value } : lesson
          )),
        }
        : module
    )));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    setFormError("");

    const payload = {
      ...form,
      price: Number(form.price),
      technologies: form.technologies.split(",").map((technology) => technology.trim()).filter(Boolean),
      learningObjectives: form.learningObjectives.split("\n").map((objective) => objective.trim()).filter(Boolean),
      whatStudentsWillLearn: form.whatStudentsWillLearn.split("\n").map((item) => item.trim()).filter(Boolean),
      prerequisites: form.prerequisites.split("\n").map((prerequisite) => prerequisite.trim()).filter(Boolean),
      isPublished: form.status === "published" && form.isPublished,
    };
    if (payload.isPublished) {
      const missingField = [
        ["title", payload.title],
        ["description", payload.description],
        ["category", payload.category],
        ["level", payload.level],
        ["duration", payload.duration],
      ].find(([, value]) => !String(value || "").trim());
      if (missingField) {
        setFormError(`Add a course ${missingField[0]} before publishing.`);
        setIsSaving(false);
        return;
      }
      if (!payload.learningObjectives.length) {
        setFormError("Add at least one learning objective before publishing.");
        setIsSaving(false);
        return;
      }
    }

    try {
      let courseId = savedCourseId;
      if (courseId) {
        await api.put(`/courses/${courseId}`, payload, { authTokenKey: "amade_admin_token" });
      } else {
        const response = await api.post("/courses", payload, { authTokenKey: "amade_admin_token" });
        courseId = response.data.data._id;
        setSavedCourseId(courseId);
        setEditingCourse(response.data.data);
      }

      for (const [moduleIndex, module] of curriculum.entries()) {
        if (module.isLegacyGroup) {
          for (const [lessonIndex, lesson] of module.lessons.entries()) {
            if (!lesson.title.trim()) continue;
            const lessonPayload = {
              ...lesson,
              module: null,
              order: Number(lesson.order) || lessonIndex + 1,
              estimatedMinutes: Number(lesson.estimatedMinutes) || 15,
            };
            if (lesson._id) {
              await api.put(`/lessons/${lesson._id}`, lessonPayload, { authTokenKey: "amade_admin_token" });
            } else {
              const lessonResponse = await api.post(`/courses/${courseId}/lessons`, lessonPayload, { authTokenKey: "amade_admin_token" });
              const createdLesson = lessonResponse.data.data;
              setCurriculum((current) => current.map((item, index) => (
                index === moduleIndex
                  ? {
                    ...item,
                    lessons: item.lessons.map((currentLesson, itemIndex) => (
                      itemIndex === lessonIndex ? { ...currentLesson, ...createdLesson } : currentLesson
                    )),
                  }
                  : item
              )));
            }
          }
          continue;
        }
        if (!module.title.trim()) {
          if (module.lessons.some((lesson) => lesson.title.trim())) {
            throw new Error(`Enter a title for module ${moduleIndex + 1}.`);
          }
          continue;
        }

        const modulePayload = {
          title: module.title.trim(),
          description: module.description || "",
          isPublished: Boolean(module.isPublished),
          order: module.order || moduleIndex + 1,
        };
        const moduleResponse = module._id
          ? await api.put(`/modules/${module._id}`, modulePayload, { authTokenKey: "amade_admin_token" })
          : await api.post(`/modules/course/${courseId}`, modulePayload, { authTokenKey: "amade_admin_token" });
        const moduleId = moduleResponse.data.data._id;
        if (!module._id) {
          setCurriculum((current) => current.map((item, index) => (
            index === moduleIndex ? { ...item, _id: moduleId } : item
          )));
        }
        for (const [lessonIndex, lesson] of module.lessons.entries()) {
          if (!lesson.title.trim()) continue;
          const lessonPayload = {
            ...lesson,
            module: moduleId,
            order: Number(lesson.order) || lessonIndex + 1,
            estimatedMinutes: Number(lesson.estimatedMinutes) || 15,
          };
          if (lesson._id) {
            await api.put(`/lessons/${lesson._id}`, lessonPayload, { authTokenKey: "amade_admin_token" });
          } else {
            const lessonResponse = await api.post(`/courses/${courseId}/lessons`, lessonPayload, { authTokenKey: "amade_admin_token" });
            const createdLesson = lessonResponse.data.data;
            setCurriculum((current) => current.map((item, index) => (
              index === moduleIndex
                ? {
                  ...item,
                  lessons: item.lessons.map((currentLesson, itemIndex) => (
                    itemIndex === lessonIndex ? { ...currentLesson, ...createdLesson } : currentLesson
                  )),
                }
                : item
            )));
          }
        }
      }
      closeForm();
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setFormError(requestError.response?.data?.message || requestError.message || "Course could not be saved. Please check the fields and try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleThumbnailUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const payload = new FormData();
    payload.append("image", file);
    setIsUploadingThumbnail(true);
    setFormError("");
    try {
      const { data } = await api.post("/uploads/image", payload, {
        authTokenKey: "amade_admin_token",
        headers: { "Content-Type": "multipart/form-data" },
      });
      setForm((current) => current ? { ...current, thumbnail: data.data.url } : current);
    } catch (requestError) {
      setFormError(requestError.response?.data?.message || "Thumbnail could not be uploaded.");
    } finally {
      setIsUploadingThumbnail(false);
      event.target.value = "";
    }
  };

  const handleDeleteCourse = async (course) => {
    const confirmed = window.confirm(
      `Permanently delete "${course.title}"? Courses with modules, lessons, or enrollments must be archived instead.`,
    );
    if (!confirmed) return;

    setDeletingCourseId(course._id);
    setError("");
    try {
      await api.delete(`/courses/${course._id}`, { authTokenKey: "amade_admin_token" });
      if (page > 1 && result?.data.length === 1) {
        setPage((current) => current - 1);
      } else {
        setRefreshKey((current) => current + 1);
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Course could not be deleted.");
    } finally {
      setDeletingCourseId(null);
    }
  };

  const changeStatus = (nextStatus) => {
    setPage(1);
    setStatus(nextStatus);
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:flex">
      <aside className="flex w-full flex-col bg-slate-950 text-white lg:min-h-screen lg:w-64 lg:shrink-0">
        <Link to="/admin" className="flex items-center gap-3 border-b border-white/10 px-6 py-6">
          <span className="grid size-10 place-items-center rounded-xl bg-green-400 text-slate-950"><ShieldCheck aria-hidden="true" size={22} /></span>
          <span><span className="block font-black tracking-wide">AMADE</span><span className="text-xs text-slate-400">Admin workspace</span></span>
        </Link>
        <nav aria-label="Admin navigation" className="flex gap-2 overflow-x-auto p-4 lg:flex-1 lg:flex-col">
          <Link to="/admin" className="flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"><ArrowLeft aria-hidden="true" size={18} /> Dashboard</Link>
          <Link to="/admin/courses" aria-current="page" className="flex shrink-0 items-center gap-3 rounded-xl bg-white/10 px-4 py-3 text-sm font-semibold text-white"><BookOpen aria-hidden="true" size={18} /> Courses</Link>
          <Link to="/admin/students" className="flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-slate-300 transition hover:bg-white/10 hover:text-white">Students</Link>
          <Link to="/admin/enrollments" className="flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-slate-300 transition hover:bg-white/10 hover:text-white">Enrollments</Link>
        </nav>
        <div className="hidden border-t border-white/10 p-4 lg:block">
          <div className="mb-3 truncate px-2 text-sm font-medium text-slate-300">{user.name}</div>
          <button onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm text-slate-300 transition hover:bg-white/10 hover:text-white"><LogOut aria-hidden="true" size={18} /> Sign out</button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-green-700 dark:text-green-400">Academy</p>
            <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-4xl">Courses</h1>
            <p className="mt-2 text-slate-600 dark:text-slate-300">Create and update course details and publishing status.</p>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={logout} className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white lg:hidden">Sign out</button>
            <button onClick={startCreate} className="inline-flex items-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800 dark:bg-green-500 dark:text-slate-950">
              <Plus aria-hidden="true" size={17} /> Add course
            </button>
          </div>
        </header>

        {(formError || error) && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{formError || error}</p>}

        {form && (
          <section aria-label={editingCourse ? "Edit course" : "Create course"} className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-green-700 dark:text-green-400">{editingCourse ? "Update course" : "New course"}</p>
                <h2 className="mt-1 text-xl font-extrabold">{editingCourse ? editingCourse.title : "Course details"}</h2>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowCoursePreview((visible) => !visible)} className="rounded-lg border border-green-600 px-3 py-2 text-sm font-semibold text-green-800 dark:text-green-300">{showCoursePreview ? "Hide preview" : "Preview course"}</button>
                <button type="button" onClick={closeForm} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold dark:border-slate-700">Close</button>
              </div>
            </div>

            {showCoursePreview && (
              <article aria-label="Course preview" className="mt-5 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
                {form.thumbnail && <img src={resolveMediaUrl(form.thumbnail)} alt="" className="h-48 w-full object-cover" />}
                <div className="p-5">
                  <p className="text-xs font-bold uppercase tracking-wider text-green-700 dark:text-green-400">{form.category || "Course category"}</p>
                  <h3 className="mt-2 text-2xl font-black">{form.title || "Course title preview"}</h3>
                  {form.subtitle && <p className="mt-1 font-semibold text-slate-700 dark:text-slate-200">{form.subtitle}</p>}
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-slate-600 dark:text-slate-300">{form.description || "Course description preview."}</p>
                  <p className="mt-3 text-sm text-slate-500">{form.level || "Level"} · {form.language || "Language"} · {form.duration || "Duration"} · {form.price ? `$${form.price}` : "Free"}</p>
                  {form.instructorName && <p className="mt-2 text-sm text-slate-500">Instructor: {form.instructorName}</p>}
                  {form.technologies.trim() && <p className="mt-2 text-sm text-slate-500">Technologies: {form.technologies}</p>}
                  {form.learningObjectives.split("\n").some((objective) => objective.trim()) && (
                    <div className="mt-4">
                      <h4 className="font-bold">Learning objectives</h4>
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
                        {form.learningObjectives.split("\n").filter((objective) => objective.trim()).map((objective, index) => <li key={`preview-objective-${index}`}>{objective}</li>)}
                      </ul>
                    </div>
                  )}
                  <p className="mt-4 text-xs font-semibold text-amber-700 dark:text-amber-300">Preview only — not public until the course passes publishing validation.</p>
                </div>
              </article>
            )}

            <form onSubmit={handleSubmit} className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold sm:col-span-1">Title
                <input required maxLength={160} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold sm:col-span-1">Subtitle
                <input maxLength={220} value={form.subtitle} onChange={(event) => setForm({ ...form, subtitle: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Category
                <input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <div className="space-y-3 text-sm font-semibold">
                <label className="block">Thumbnail URL
                  <input type="url" value={form.thumbnail} onChange={(event) => setForm({ ...form, thumbnail: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                </label>
                <label className="block">Or upload an image (JPG, PNG, or WEBP; up to 5 MB)
                  <input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" disabled={isUploadingThumbnail} onChange={handleThumbnailUpload} className="mt-2 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold dark:border-slate-700 dark:bg-slate-950 dark:file:bg-slate-800" />
                </label>
                {isUploadingThumbnail && <p role="status" className="text-xs text-slate-500">Uploading thumbnail...</p>}
                {form.thumbnail && <img src={resolveMediaUrl(form.thumbnail)} alt="Course thumbnail preview" className="h-36 w-full rounded-xl object-cover" />}
              </div>
              <label className="block text-sm font-semibold">Duration
                <input value={form.duration} onChange={(event) => setForm({ ...form, duration: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Level
                <select value={form.level} onChange={(event) => setForm({ ...form, level: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950">
                  <option value="Beginner">Beginner</option>
                  <option value="Intermediate">Intermediate</option>
                  <option value="Advanced">Advanced</option>
                </select>
              </label>
              <label className="block text-sm font-semibold">Language
                <input maxLength={80} value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Instructor name
                <input maxLength={160} value={form.instructorName} onChange={(event) => setForm({ ...form, instructorName: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Price
                <input type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Status
                <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value, isPublished: event.target.value === "published" && form.isPublished })} className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950">
                  <option value="draft">Draft</option>
                  <option value="coming_soon">Coming soon</option>
                  <option value="published">Published</option>
                  <option value="archived">Archived</option>
                </select>
              </label>
              <label className="block text-sm font-semibold">Technologies
                <input value={form.technologies} onChange={(event) => setForm({ ...form, technologies: event.target.value })} placeholder="Comma-separated list" className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold sm:col-span-2">Description
                <textarea required rows="4" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="mt-2 w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Learning objectives (one per line)
                <textarea rows="4" value={form.learningObjectives} onChange={(event) => setForm({ ...form, learningObjectives: event.target.value })} className="mt-2 w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">What students will learn (one per line)
                <textarea rows="4" value={form.whatStudentsWillLearn} onChange={(event) => setForm({ ...form, whatStudentsWillLearn: event.target.value })} className="mt-2 w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <label className="block text-sm font-semibold">Prerequisites (one per line)
                <textarea rows="4" value={form.prerequisites} onChange={(event) => setForm({ ...form, prerequisites: event.target.value })} className="mt-2 w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
              </label>
              <section aria-label="Course modules and lessons" className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-950 sm:col-span-2 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-extrabold">Course modules and lessons</h3>
                    <p className="mt-1 text-sm font-normal text-slate-500">Build the course curriculum here. Lesson text and examples are saved with the course.</p>
                  </div>
                  <button type="button" onClick={() => setCurriculum((current) => [...current, createEmptyModule()])} className="rounded-lg border border-green-600 px-3 py-2 text-sm font-bold text-green-800 dark:text-green-300">
                    Add module
                  </button>
                </div>
                {isLoadingCurriculum && <p role="status" className="text-sm text-slate-500">Loading existing modules and lessons...</p>}
                {!isLoadingCurriculum && curriculum.map((module, moduleIndex) => (
                  <article key={module._id || `new-module-${moduleIndex}`} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h4 className="font-bold">{module.isLegacyGroup ? module.title : `Module ${moduleIndex + 1}`}</h4>
                      {!module._id && !module.isLegacyGroup && curriculum.length > 1 && (
                        <button type="button" onClick={() => setCurriculum((current) => current.filter((_, index) => index !== moduleIndex))} className="text-sm font-semibold text-red-700 dark:text-red-300">Remove module</button>
                      )}
                    </div>
                    {!module.isLegacyGroup && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-sm font-semibold">Module title
                          <input required={module.lessons.some((lesson) => lesson.title.trim())} maxLength={160} value={module.title} onChange={(event) => updateModuleDraft(moduleIndex, "title", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                        </label>
                        <label className="text-sm font-semibold">Module description
                          <input maxLength={2000} value={module.description || ""} onChange={(event) => updateModuleDraft(moduleIndex, "description", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                        </label>
                        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
                          <input type="checkbox" checked={Boolean(module.isPublished)} onChange={(event) => updateModuleDraft(moduleIndex, "isPublished", event.target.checked)} className="size-4 accent-green-600" />
                          Publish module
                        </label>
                      </div>
                    )}
                    {module.lessons.map((lesson, lessonIndex) => (
                      <div key={lesson._id || `new-lesson-${moduleIndex}-${lessonIndex}`} className="space-y-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700 sm:p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h5 className="font-semibold">{lesson.title || `Lesson ${lessonIndex + 1}`}</h5>
                          {!lesson._id && module.lessons.length > 1 && (
                            <button type="button" onClick={() => setCurriculum((current) => current.map((item, index) => (
                              index === moduleIndex ? { ...item, lessons: item.lessons.filter((_, itemIndex) => itemIndex !== lessonIndex) } : item
                            )))} className="text-sm font-semibold text-red-700 dark:text-red-300">Remove lesson</button>
                          )}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="text-sm font-semibold">Lesson title
                            <input maxLength={180} value={lesson.title} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "title", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                          <label className="text-sm font-semibold">Estimated minutes
                            <input type="number" min="1" max="1440" value={lesson.estimatedMinutes} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "estimatedMinutes", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                          <label className="text-sm font-semibold sm:col-span-2">Lesson description
                            <textarea rows="2" maxLength={2000} value={lesson.description || ""} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "description", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                          <label className="text-sm font-semibold sm:col-span-2">English lesson content
                            <textarea rows="5" value={lesson.englishContent || ""} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "englishContent", event.target.value)} placeholder="Write lesson explanations in Markdown..." className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                          <label className="text-sm font-semibold sm:col-span-2">Afaan Oromoo summary
                            <textarea rows="3" value={lesson.oromoSummary || ""} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "oromoSummary", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                          <label className="text-sm font-semibold sm:col-span-2">Practical examples
                            <textarea rows="3" value={lesson.practicalExamples || ""} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "practicalExamples", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                          <label className="text-sm font-semibold">Code language
                            <select value={lesson.codeLanguage || "javascript"} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "codeLanguage", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal dark:border-slate-700 dark:bg-slate-950">
                              {["javascript", "typescript", "python", "html", "css", "json", "bash", "text"].map((language) => <option key={language} value={language}>{language}</option>)}
                            </select>
                          </label>
                          <label className="flex items-center gap-2 text-sm font-semibold">
                            <input type="checkbox" checked={Boolean(lesson.isPublished)} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "isPublished", event.target.checked)} className="size-4 accent-green-600" />
                            Publish lesson
                          </label>
                          <label className="text-sm font-semibold sm:col-span-2">Code examples
                            <textarea rows="4" value={lesson.codeExamples || ""} onChange={(event) => updateLessonDraft(moduleIndex, lessonIndex, "codeExamples", event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm font-normal dark:border-slate-700 dark:bg-slate-950" />
                          </label>
                        </div>
                      </div>
                    ))}
                    <button type="button" onClick={() => setCurriculum((current) => current.map((item, index) => (
                      index === moduleIndex ? { ...item, lessons: [...item.lessons, createEmptyLesson()] } : item
                    )))} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-slate-700">Add lesson</button>
                  </article>
                ))}
              </section>
              <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
                <input type="checkbox" checked={form.isPublished} disabled={form.status !== "published"} onChange={(event) => setForm({ ...form, isPublished: event.target.checked })} className="size-4 accent-green-600" />
                Publicly visible on the Academy
              </label>
              <label className="flex items-start gap-2 text-sm font-semibold sm:col-span-2">
                <input type="checkbox" checked={form.isCurriculumPublic} onChange={(event) => setForm({ ...form, isCurriculumPublic: event.target.checked })} className="mt-0.5 size-4 accent-green-600" />
                <span>Show the curriculum outline publicly<span className="mt-1 block font-normal text-slate-500">Only published module and lesson titles, descriptions, and study times are shown. Lesson materials remain private.</span></span>
              </label>
              <div className="flex flex-wrap gap-3 sm:col-span-2">
                <button type="submit" disabled={isSaving || isUploadingThumbnail || isLoadingCurriculum} className="rounded-xl bg-slate-950 px-5 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60 dark:bg-green-500 dark:text-slate-950">{isSaving ? "Saving..." : editingCourse ? "Save changes" : "Create course"}</button>
                <button type="button" onClick={closeForm} className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-semibold dark:border-slate-700">Cancel</button>
              </div>
            </form>
          </section>
        )}

        <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 border-b border-slate-100 p-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="relative min-w-0 flex-1 sm:max-w-md">
              <Search aria-hidden="true" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <label className="sr-only" htmlFor="course-search">Search courses</label>
              <input id="course-search" type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search title, category, or description..." className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-3 text-sm outline-none focus:border-green-600 focus:ring-4 focus:ring-green-600/10 dark:border-slate-700 dark:bg-slate-950" />
            </div>
            <label className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              Course status
              <select value={status} onChange={(event) => changeStatus(event.target.value)} className="ml-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-white">
                <option value="all">All courses</option>
                <option value="draft">Draft</option>
                <option value="coming_soon">Coming soon</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-190 text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
                <tr><th scope="col" className="px-5 py-3">Course</th><th scope="col" className="px-5 py-3">Category</th><th scope="col" className="px-5 py-3">Price</th><th scope="col" className="px-5 py-3">Visibility</th><th scope="col" className="px-5 py-3">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {isLoading && <tr><td colSpan="5" className="px-5 py-12 text-center text-slate-500">Loading courses...</td></tr>}
                {!isLoading && !error && result?.data.length === 0 && <tr><td colSpan="5" className="px-5 py-12 text-center text-slate-500">No courses match these filters.</td></tr>}
                {!isLoading && !error && result?.data.map((course) => (
                  <tr key={course._id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-4"><span className="font-bold">{course.title}</span><span className="mt-1 block text-xs text-slate-500">{course.duration || "Duration not set"} · {course.level || "Level not set"}</span></td>
                    <td className="px-5 py-4">{course.category || "General"}</td>
                    <td className="px-5 py-4 tabular-nums">{course.price ? `$${course.price}` : "Free"}</td>
                    <td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${course.isPublished ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>{course.isPublished ? "Public" : course.status.replace("_", " ")}</span></td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap gap-3">
                        <button onClick={() => startEdit(course)} className="font-bold text-blue-700 hover:underline dark:text-blue-300">Edit</button>
                        <Link to={`/admin/courses/${course._id}/content`} className="font-bold text-green-700 hover:underline dark:text-green-300">Content</Link>
                        {user.role === "super_admin" && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCourse(course)}
                            disabled={Boolean(deletingCourseId)}
                            aria-label={`Delete ${course.title}`}
                            className="inline-flex items-center gap-1 font-bold text-red-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-300"
                          >
                            <Trash2 aria-hidden="true" size={14} />
                            {deletingCourseId === course._id ? "Deleting..." : "Delete"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            <p className="text-sm text-slate-500">{result ? `${result.pagination.total} course${result.pagination.total === 1 ? "" : "s"}` : " "}</p>
            <div className="flex items-center gap-2">
              <button onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1 || isLoading} aria-label="Previous page" className="grid size-9 place-items-center rounded-lg border border-slate-200 disabled:opacity-40 dark:border-slate-700"><ChevronLeft aria-hidden="true" size={18} /></button>
              <span className="min-w-20 text-center text-sm text-slate-600 dark:text-slate-300">Page {result?.pagination.page || page} of {Math.max(1, result?.pagination.pages || 1)}</span>
              <button onClick={() => setPage((current) => current + 1)} disabled={isLoading || page >= (result?.pagination.pages || 1)} aria-label="Next page" className="grid size-9 place-items-center rounded-lg border border-slate-200 disabled:opacity-40 dark:border-slate-700"><ChevronRight aria-hidden="true" size={18} /></button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

export default AdminCourses;
