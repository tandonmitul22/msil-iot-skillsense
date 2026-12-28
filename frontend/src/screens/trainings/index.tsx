import TrainingList from "./TrainingList";
import TrainingPage from "./TrainingPage";

export default function TrainingsScreen({ id }: { id?: string }) {
  return id ? <TrainingPage key={id} id={id} /> : <TrainingList />;
}
