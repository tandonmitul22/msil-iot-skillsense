import Assign from "./Assign";
import Browse from "./Browse";
import Builder from "./Builder";
import PathwayList from "./PathwayList";

export default function PathwaysScreen({ id }: { id?: string }) {
  if (id === "browse") return <Browse />;
  if (id === "assign") return <Assign />;
  return id ? <Builder key={id} id={id} /> : <PathwayList />;
}
